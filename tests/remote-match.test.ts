import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { io, type Socket } from "socket.io-client";
import { createApplication, type AppOptions } from "../server/src/app";
import { demoPosition } from "../server/src/table-demo";
import { MemoryRoomStore } from "../server/src/store";
import { RoomService } from "../server/src/rooms";
import type { Action } from "../engine/src";
import type { MatchSnapshot } from "../shared/src/game-protocol";
import type { Reply, Session } from "../shared/src";
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
const good = (r: Reply) => {
  if (!r.ok) throw new Error(r.code + ": " + r.message);
  return r;
};
async function cmd(s: Socket, value: Record<string, unknown>) {
  return (await s.timeout(3000).emitWithAck("room.command", {
    requestId: randomUUID(),
    ...value,
  })) as Reply;
}
async function setup(options: AppOptions = {}) {
  const app = await createApplication({ commandLimit: 100000, ...options });
  cleanup.push(app.close);
  await new Promise<void>((r) => app.server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(app.server.address() as { port: number }).port}`;
  async function client() {
    const s = io(url, { transports: ["websocket"], forceNew: true });
    cleanup.push(async () => {
      s.disconnect();
    });
    await new Promise<void>((r, j) => {
      s.once("connect", r);
      s.once("connect_error", j);
    });
    return s;
  }
  return { ...app, url, client };
}
async function seated(options: AppOptions = {}) {
  const a = await setup(options),
    red = await a.client(),
    blue = await a.client();
  const r = good(
    await cmd(red, { type: "create", nickname: "A", mode: "normal" }),
  );
  const b = good(
    await cmd(blue, { type: "join", nickname: "B", code: r.room!.code }),
  );
  const ready = good(
    await cmd(red, {
      type: "ready",
      ready: true,
      expectedVersion: b.room!.version,
    }),
  );
  const all = good(
    await cmd(blue, {
      type: "ready",
      ready: true,
      expectedVersion: ready.room!.version,
    }),
  );
  return {
    ...a,
    red,
    blue,
    redSession: r.session!,
    blueSession: b.session!,
    code: r.room!.code,
    waiting: all.room!,
  };
}
const fixed = {
  roomOptions: {
    createGame: (mode: "normal" | "beginner") => demoPosition("battle", mode),
  },
};
async function start(options: AppOptions = fixed) {
  const a = await seated(options),
    r = good(
      await cmd(a.red, { type: "start", expectedVersion: a.waiting.version }),
    );
  return { ...a, initial: r.game! };
}
async function move(
  s: Socket,
  g: MatchSnapshot,
  action: Action,
  requestId = randomUUID(),
) {
  return cmd(s, {
    type: "game-action",
    requestId,
    matchId: g.matchId,
    expectedRevision: g.view.revision,
    action,
  });
}
async function sync(s: Socket) {
  return good(await cmd(s, { type: "sync" })).game!;
}
function privacy(red: MatchSnapshot, blue: MatchSnapshot) {
  expect(red.viewer).toBe("red");
  expect(blue.viewer).toBe("blue");
  expect(red.matchId).toBe(blue.matchId);
  expect(red.view.board).toEqual(blue.view.board);
  expect(red.view.revision).toBe(blue.view.revision);
  expect(red.view.claims).toEqual(blue.view.claims);
  expect(red.view.players.blue).not.toHaveProperty("hand");
  expect(blue.view.players.red).not.toHaveProperty("hand");
  for (const tile of blue.view.players.blue.hand!)
    expect(JSON.stringify(red)).not.toContain(tile.id);
  for (const tile of red.view.players.red.hand!)
    expect(JSON.stringify(blue)).not.toContain(tile.id);
  for (const g of [red, blue])
    for (const c of ["red", "blue"]) {
      expect(g.view.players[c]).not.toHaveProperty("supply");
      expect(g.view.players[c]).not.toHaveProperty("removed");
    }
}
describe("真实双座位远程协议", () => {
  it("完整快照重载保留技能、基地队列和已确认操作记录", async () => {
    const store = new MemoryRoomStore(),
      one = new RoomService(store, fixed.roomOptions);
    await one.initialize();
    const run = (s: RoomService, id: string, value: any) =>
      s.execute(id, { requestId: randomUUID(), ...value });
    const red = good(await run(one, "R", { type: "create", nickname: "A" })),
      blue = good(
        await run(one, "B", {
          type: "join",
          nickname: "B",
          code: red.room!.code,
        }),
      );
    let r = good(
      await run(one, "R", {
        type: "ready",
        ready: true,
        expectedVersion: blue.room!.version,
      }),
    );
    r = good(
      await run(one, "B", {
        type: "ready",
        ready: true,
        expectedVersion: r.room!.version,
      }),
    );
    r = good(
      await run(one, "R", { type: "start", expectedVersion: r.room!.version }),
    );
    const captain = r.game!.view.players.red.hand!.find((t) => t.type === 2)!,
      action = {
        type: "game-action",
        requestId: randomUUID(),
        matchId: r.game!.matchId,
        expectedRevision: 0,
        action: { type: "place", tileId: captain.id, target: "S1" },
      };
    const placed = good(await run(one, "R", action));
    await one.disconnect("R");
    await one.disconnect("B");
    const two = new RoomService(store);
    await two.initialize();
    good(await run(two, "R2", { type: "resume", session: red.session }));
    const loaded = good(
      await run(two, "B2", { type: "resume", session: blue.session }),
    );
    expect(loaded.game!.view.baseQueue).toHaveLength(1);
    expect(loaded.game!.view.troopEffect?.kind).toBe("captain");
    expect(loaded.game!.view.board).toEqual(placed.game!.view.board);
    expect(good(await run(two, "R2", action)).game!.view.revision).toBe(1);
  });
  it("只有双方在线准备后房主可开局，双方收到各自手牌，第三人无权读取", async () => {
    const a = await seated(fixed),
      third = await a.client(),
      foreign: unknown[] = [];
    third.on("game.state", (g) => foreign.push(g));
    expect(
      await cmd(a.blue, { type: "start", expectedVersion: a.waiting.version }),
    ).toMatchObject({ code: "HOST_ONLY" });
    const r = good(
      await cmd(a.red, { type: "start", expectedVersion: a.waiting.version }),
    );
    expect(r.room?.phase).toBe("playing");
    privacy(r.game!, await sync(a.blue));
    expect(JSON.stringify(r.room)).not.toMatch(/tokenHash|sourceTileId|supply/);
    expect(
      await cmd(third, { type: "join", nickname: "C", code: a.code }),
    ).toMatchObject({ code: "ROOM_FULL" });
    expect(await cmd(third, { type: "sync" })).toMatchObject({
      code: "NOT_JOINED",
    });
    expect(foreign).toHaveLength(0);
  });
  it("未准备不能开局；模式在创建时固定", async () => {
    const a = await setup(fixed),
      red = await a.client(),
      r = good(
        await cmd(red, { type: "create", nickname: "A", mode: "beginner" }),
      );
    expect(r.room?.mode).toBe("beginner");
    expect(
      await cmd(red, { type: "start", expectedVersion: r.room!.version }),
    ).toMatchObject({ code: "NOT_READY" });
  });
  it("双方实时同步队长、铁巨人、城堡返还和永久奖章", async () => {
    const a = await start();
    let g = a.initial;
    const pushed: MatchSnapshot[] = [];
    a.blue.on("game.state", (v) => {
      if (v) pushed.push(v);
    });
    const captain = g.view.players.red.hand!.find((t) => t.type === 2)!;
    g = good(
      await move(a.red, g, { type: "place", tileId: captain.id, target: "S1" }),
    ).game!;
    const iron = g.view.players.red.hand!.find((t) => t.type === 3)!;
    g = good(
      await move(a.red, g, { type: "place", tileId: iron.id, target: "M1" }),
    ).game!;
    g = good(await move(a.red, g, { type: "resolve", target: "L1" })).game!;
    g = good(await move(a.red, g, { type: "resolve", target: "M1" })).game!;
    expect(g.view.turn).toBe("blue");
    expect(g.viewer).toBe("red");
    expect(g.view.players.red.medals).toBe(1);
    const blue = await sync(a.blue);
    privacy(g, blue);
    expect(pushed.some((v) => v.view.revision === 4)).toBe(true);
    expect(
      pushed.every((v) => v.viewer === "blue" && !v.view.players.red.hand),
    ).toBe(true);
  });
  it("阻止抢回合、伪造颜色、旧版本、另一房间对局和错误手牌实例", async () => {
    const a = await start(),
      blue = await sync(a.blue);
    expect(await move(a.blue, blue, { type: "draw" })).toMatchObject({
      code: "NOT_YOUR_TURN",
    });
    expect(
      await cmd(a.red, {
        type: "game-action",
        matchId: a.initial.matchId,
        expectedRevision: 0,
        action: { type: "draw" },
        actor: "blue",
      }),
    ).toMatchObject({ code: "INVALID_REQUEST" });
    const enemyId = blue.view.players.blue.hand![0].id;
    expect(
      await move(a.red, a.initial, {
        type: "place",
        tileId: enemyId,
        target: "T1",
      }),
    ).toMatchObject({ code: "TILE_NOT_IN_HAND" });
    good(await move(a.red, a.initial, { type: "draw" }));
    expect(await move(a.red, a.initial, { type: "draw" })).toMatchObject({
      code: "STALE_STATE",
    });
    expect(
      await cmd(a.red, {
        type: "game-action",
        matchId: randomUUID(),
        expectedRevision: 1,
        action: { type: "draw" },
      }),
    ).toMatchObject({ code: "STALE_MATCH" });
  });
  it("成功请求重放不重复抽牌，断线恢复后原请求仍幂等", async () => {
    const a = await start(),
      id = randomUUID();
    const r = good(await move(a.red, a.initial, { type: "draw" }, id));
    expect(
      good(await move(a.red, a.initial, { type: "draw" }, id)).game!.view
        .revision,
    ).toBe(1);
    a.red.disconnect();
    const replacement = await a.client();
    good(await cmd(replacement, { type: "resume", session: a.redSession }));
    const replay = good(
      await move(replacement, a.initial, { type: "draw" }, id),
    );
    expect(replay.game!.view.revision).toBe(1);
    expect(replay.game!.view.players.red.handCount).toBe(
      r.game!.view.players.red.handCount,
    );
    expect(
      await move(replacement, a.initial, { type: "skip" }, id),
    ).toMatchObject({ code: "REQUEST_ID_REUSED" });
  });
  it("对方离线暂停，重连保留当前技能队列，不洗牌或换座位", async () => {
    const a = await start(),
      captain = a.initial.view.players.red.hand!.find((t) => t.type === 2)!;
    const g = good(
      await move(a.red, a.initial, {
        type: "place",
        tileId: captain.id,
        target: "S1",
      }),
    ).game!;
    a.blue.disconnect();
    await new Promise((r) => setTimeout(r, 30));
    const paused = await sync(a.red);
    expect(paused.paused).toBe(true);
    expect(await move(a.red, paused, { type: "skip" })).toMatchObject({
      code: "PEER_OFFLINE",
    });
    const again = await a.client(),
      resumed = good(
        await cmd(again, { type: "resume", session: a.blueSession }),
      );
    expect(resumed.game?.viewer).toBe("blue");
    expect(resumed.game?.view.troopEffect?.kind).toBe("captain");
    expect(resumed.game?.view.revision).toBe(g.view.revision);
    expect((await sync(a.red)).paused).toBe(false);
  });
  it("存储失败不确认、不广播新动作；同一请求可在恢复后重试", async () => {
    class Faulty extends MemoryRoomStore {
      fail = false;
      override async save(code: string, room: unknown) {
        if (this.fail) throw new Error("offline");
        return super.save(code, room);
      }
    }
    const store = new Faulty(),
      a = await start({ ...fixed, store }),
      id = randomUUID();
    store.fail = true;
    expect(await move(a.red, a.initial, { type: "draw" }, id)).toMatchObject({
      code: "STORE_UNAVAILABLE",
    });
    expect((await sync(a.blue)).view.revision).toBe(0);
    store.fail = false;
    expect(
      good(await move(a.red, a.initial, { type: "draw" }, id)).game!.view
        .revision,
    ).toBe(1);
  });
  it("结束后双方同意才重开，新对局编号隔离旧动作", async () => {
    const a = await start({
        roomOptions: { createGame: (mode) => demoPosition("endgame", mode) },
      }),
      tile = a.initial.view.players.red.hand!.find((t) => t.type === 7)!;
    let r = good(
      await move(a.red, a.initial, {
        type: "place",
        tileId: tile.id,
        target: "HB",
      }),
    );
    expect(r.room?.phase).toBe("finished");
    const old = r.game!;
    r = good(
      await cmd(a.red, { type: "rematch", expectedVersion: r.room!.version }),
    );
    expect(r.game?.matchId).toBe(old.matchId);
    const b = good(
      await cmd(a.blue, { type: "rematch", expectedVersion: r.room!.version }),
    );
    expect(b.game?.matchId).not.toBe(old.matchId);
    expect(b.game?.view.revision).toBe(0);
    expect(await move(a.red, old, { type: "draw" })).toMatchObject({
      code: "STALE_MATCH",
    });
  });
  it("明确退出会结束房间；单纯断线不会判负或释放给第三人", async () => {
    const a = await start(),
      closed = new Promise<void>((resolve) =>
        a.blue.once("room.closed", () => resolve()),
      );
    const r = good(
      await cmd(a.red, {
        type: "leave",
        expectedVersion: a.initial.roomVersion,
      }),
    );
    await closed;
    expect(r.room).toBeNull();
    expect(await cmd(a.blue, { type: "sync" })).toMatchObject({
      code: "NOT_JOINED",
    });
    expect(a.rooms.publicRoom(a.code)).toBeNull();
  });
});
function pick(g: MatchSnapshot): Action {
  const legal = g.view.legal,
    plays = legal.placements.flatMap((p) =>
      p.targets.map((target) => ({
        type: "place" as const,
        tileId: p.tileId,
        target,
      })),
    );
  const hq = plays.find((a) => a.target === (g.viewer === "red" ? "HB" : "HR"));
  if (hq) return hq;
  if (g.view.phase === "turn") {
    if (legal.draw && (plays.length === 0 || Math.random() < 0.25))
      return { type: "draw" };
    return plays[Math.floor(Math.random() * plays.length)];
  }
  if (legal.effect?.kind === "captain")
    return plays.length
      ? plays[Math.floor(Math.random() * plays.length)]
      : { type: "skip" };
  if (legal.effect?.kind === "return-own") return { type: "skip" };
  if (legal.effect?.targets.length)
    return { type: "resolve", target: legal.effect.targets[0] };
  return { type: "resolve" };
}
describe("双客户端从邀请到结算的完整闭环", () => {
  for (let n = 0; n < 4; n++)
    it(`完整远程协议对局 ${n + 1}`, async () => {
      const a = await start({});
      let red = await sync(a.red),
        blue = await sync(a.blue),
        steps = 0;
      while (!red.view.result && steps < 600) {
        privacy(red, blue);
        const active = red.view.turn === "red" ? red : blue,
          socket = active.viewer === "red" ? a.red : a.blue;
        good(await move(socket, active, pick(active)));
        red = await sync(a.red);
        blue = await sync(a.blue);
        steps++;
      }
      expect(steps).toBeLessThan(600);
      expect(red.view.result).not.toBeNull();
      expect(red.view.result).toEqual(blue.view.result);
      privacy(red, blue);
    });
});
