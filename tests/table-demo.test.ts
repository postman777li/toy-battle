import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { createApplication, type AppOptions } from "../server/src/app";
import { demoPosition } from "../server/src/table-demo";
import { restoreGame, serializeGame, type Action } from "../engine/src";
import type { DemoCreated, DemoSnapshot } from "../shared/src/demo-protocol";

const closers: Array<() => Promise<void>> = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const close of closers.splice(0)) await close();
});
async function setup(options: AppOptions = {}) {
  const app = await createApplication(options);
  closers.push(app.close);
  await new Promise<void>((resolve) =>
    app.server.listen(0, "127.0.0.1", resolve),
  );
  const base = `http://127.0.0.1:${(app.server.address() as { port: number }).port}/api/demo`;
  async function api(
    path: string,
    method = "GET",
    data?: unknown,
    token?: string,
    headers: Record<string, string> = {},
  ) {
    const response = await fetch(base + path, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      ...(data !== undefined ? { body: JSON.stringify(data) } : {}),
    });
    return {
      status: response.status,
      body:
        response.status === 204
          ? null
          : response.headers.get("content-type")?.includes("application/json")
            ? await response.json()
            : await response.text(),
    };
  }
  async function create(scenario = "battle") {
    const r = await api("/sessions", "POST", { scenario, mode: "normal" });
    expect(r.status).toBe(201);
    return r.body as DemoCreated;
  }
  async function move(
    s: DemoCreated | DemoSnapshot,
    token: string,
    action: Action,
  ) {
    const r = await api(
      "/action",
      "POST",
      { requestId: randomUUID(), expectedRevision: s.view.revision, action },
      token,
    );
    expect(r.status).toBe(200);
    return r.body as DemoSnapshot;
  }
  return { app, base, api, create, move };
}
describe("第五步同机试玩驱动", () => {
  for (const scenario of ["battle", "opening", "endgame"] as const)
    for (const mode of ["normal", "beginner"] as const)
      it(`${scenario}/${mode} 场景保持48枚配件与合法快照`, () => {
        const state = demoPosition(scenario, mode);
        expect(restoreGame(JSON.parse(serializeGame(state)))).toEqual(state);
        expect(state.mode).toBe(mode);
      });
  it("初始化只返回当前方手牌；完整供应和移出棋子不进入网络响应", async () => {
    const { create } = await setup(),
      s = await create();
    expect(s.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(s.viewer).toBe("red");
    expect(s.view.players.red.hand).toHaveLength(6);
    expect(s.view.players.blue).not.toHaveProperty("hand");
    for (const c of ["red", "blue"]) {
      expect(s.view.players[c]).not.toHaveProperty("supply");
      expect(s.view.players[c]).not.toHaveProperty("removed");
    }
    expect(s.view).not.toHaveProperty("token");
  });
  it("没有试玩凭证不能读取、操作或销毁棋局", async () => {
    const { api } = await setup();
    expect((await api("/state")).status).toBe(401);
    expect(
      (
        await api("/action", "POST", {
          requestId: randomUUID(),
          expectedRevision: 0,
          action: { type: "draw" },
        })
      ).status,
    ).toBe(401);
    expect((await api("/session", "DELETE")).status).toBe(401);
  });
  it("队长→铁巨人→城堡返还按真实规则结算，换方后不暴露上一方手牌", async () => {
    const { create, move } = await setup(),
      initial = await create(),
      token = initial.token;
    const captain = initial.view.players.red.hand!.find((t) => t.type === 2)!;
    let s = await move(initial, token, {
      type: "place",
      tileId: captain.id,
      target: "S1",
    });
    expect(s.view.troopEffect?.kind).toBe("captain");
    const iron = s.view.players.red.hand!.find((t) => t.type === 3)!;
    s = await move(s, token, { type: "place", tileId: iron.id, target: "M1" });
    expect(s.view.players.red.medals).toBe(1);
    expect(s.view.troopEffect?.kind).toBe("remove-enemy");
    s = await move(s, token, { type: "resolve", target: "L1" });
    expect(s.view.phase).toBe("base");
    expect(s.view.discard.at(-1)?.type).toBe(7);
    expect(s.view.legal.effect?.targets).not.toContain("S1");
    s = await move(s, token, { type: "resolve", target: "M1" });
    expect(s.viewer).toBe("blue");
    expect(s.view.players.red).not.toHaveProperty("hand");
    expect(s.view.players.blue.hand).toHaveLength(4);
    expect(s.view.players.red.medals).toBe(1);
    expect(s.log.some((l) => l.message.includes("获得 1 枚奖章"))).toBe(true);
  });
  it("重放请求不会重复抽牌；复用编号和过期版本被拒绝", async () => {
    const { api, create } = await setup(),
      s = await create(),
      body = {
        requestId: randomUUID(),
        expectedRevision: 0,
        action: { type: "draw" },
      };
    const first = await api("/action", "POST", body, s.token),
      replayed = await api("/action", "POST", body, s.token);
    expect(first.status).toBe(200);
    expect(replayed.body).toEqual(first.body);
    expect(
      (await api("/state", "GET", undefined, s.token)).body.view.revision,
    ).toBe(1);
    expect(
      (
        await api(
          "/action",
          "POST",
          { ...body, action: { type: "skip" } },
          s.token,
        )
      ).body.code,
    ).toBe("REQUEST_ID_REUSED");
    expect(
      (
        await api(
          "/action",
          "POST",
          { ...body, requestId: randomUUID() },
          s.token,
        )
      ).body.code,
    ).toBe("STALE_STATE");
  });
  it("非法落点不改变确认过的棋盘", async () => {
    const { api, create } = await setup(),
      s = await create(),
      tile = s.view.players.red.hand![0];
    const r = await api(
      "/action",
      "POST",
      {
        requestId: randomUUID(),
        expectedRevision: 0,
        action: { type: "place", tileId: tile.id, target: "HB" },
      },
      s.token,
    );
    expect(r.status).toBe(422);
    const state = await api("/state", "GET", undefined, s.token);
    expect(state.body.view).toEqual(s.view);
  });
  it("收官场景能攻总部获胜；结束后不能继续动作，新棋局相互独立", async () => {
    const { api, create, move } = await setup(),
      s = await create("endgame"),
      tile = s.view.players.red.hand!.find((t) => t.type === 7)!;
    const ended = await move(s, s.token, {
      type: "place",
      tileId: tile.id,
      target: "HB",
    });
    expect(ended.view.result).toMatchObject({
      winner: "red",
      reason: "headquarters",
    });
    const denied = await api(
      "/action",
      "POST",
      {
        requestId: randomUUID(),
        expectedRevision: ended.view.revision,
        action: { type: "draw" },
      },
      s.token,
    );
    expect(denied.body.code).toBe("GAME_FINISHED");
    const fresh = await create();
    expect(fresh.token).not.toBe(s.token);
    expect(fresh.view.revision).toBe(0);
    expect((await api("/session", "DELETE", undefined, s.token)).status).toBe(
      204,
    );
    expect((await api("/state", "GET", undefined, s.token)).status).toBe(401);
    expect((await api("/state", "GET", undefined, fresh.token)).status).toBe(
      200,
    );
  });
  it("两小时未操作的临时试玩过期", async () => {
    const { api, create } = await setup(),
      s = await create(),
      now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + 2 * 60 * 60 * 1000 + 1);
    expect((await api("/state", "GET", undefined, s.token)).status).toBe(401);
  });
  it("生产环境须显式启用试玩，并拒绝外站来源", async () => {
    const disabled = await setup({ production: true });
    expect(
      (
        await disabled.api("/sessions", "POST", {
          scenario: "battle",
          mode: "normal",
        })
      ).status,
    ).toBe(404);
    const enabled = await setup({
      production: true,
      uiPreview: true,
      origins: ["https://toy.example"],
    });
    expect(
      (
        await enabled.api(
          "/sessions",
          "POST",
          { scenario: "battle", mode: "normal" },
          undefined,
          { Origin: "https://evil.example" },
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await enabled.api(
          "/sessions",
          "POST",
          { scenario: "battle", mode: "normal" },
          undefined,
          { Origin: "https://toy.example" },
        )
      ).status,
    ).toBe(201);
  });
  it("未知参数和超大正文以安全JSON拒绝", async () => {
    const { base, api } = await setup();
    expect(
      (
        await api("/sessions", "POST", {
          scenario: "battle",
          mode: "normal",
          seed: 1,
        })
      ).status,
    ).toBe(400);
    const r = await fetch(base + "/sessions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: '{"large":"' + "x".repeat(20000) + '"}',
    });
    expect(r.status).toBe(413);
    const json = await r.json();
    expect(json.code).toBe("INVALID_REQUEST");
    expect(json).not.toHaveProperty("stack");
  });
});
