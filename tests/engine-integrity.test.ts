import { describe, expect, it } from "vitest";
import {
  RuleError,
  applyAction,
  createGame,
  legalActions,
  other,
  playerView,
  restoreGame,
  serializeGame,
  type Action,
  type GameState,
} from "../engine/src";
import {
  applyAuthoritativeAction,
  createAuthoritativeGame,
  loadAuthoritativeGame,
  viewForSeat,
} from "../server/src/game-engine";
import {
  chain,
  emptyHand,
  fixture,
  give,
  put,
  seeded,
  step,
} from "./engine-fixtures";

describe("服务端裁判与恢复边界", () => {
  it("拒绝抢回合、偷用对手牌、正常回合跳过、未知目标和额外随机字段，且原状态不变", () => {
    const s = fixture(),
      tile = give(s, "red", 7),
      before = serializeGame(s);
    expect(() => applyAction(s, "blue", { type: "draw" }, () => 0)).toThrow(
      "不是你的行动",
    );
    for (const payload of [
      { type: "skip" },
      { type: "place", tileId: s.players.blue.hand[0].id, target: "T1" },
      { type: "place", tileId: tile.id, target: "UNKNOWN" },
      { type: "draw", randomIndex: 0 },
      { type: "resolve" },
      null,
    ])
      expect(() => step(s, payload as Action)).toThrow();
    expect(serializeGame(s)).toBe(before);
    expect(
      step(s, { type: "place", tileId: tile.id, target: "T1" }).revision,
    ).toBe(s.revision + 1);
  });
  it("新手模式保留队长技能但没有城堡基地事件", () => {
    let s = fixture();
    put(s, "T1", "red");
    put(s, "U1", "red");
    const a = give(s, "red", 2),
      b = give(s, "red", 7);
    s = step(s, { type: "place", tileId: a.id, target: "S1" });
    expect(s.troopEffect?.kind).toBe("captain");
    expect(s.baseQueue).toEqual([]);
    s = step(s, { type: "place", tileId: b.id, target: "M1" });
    expect(s.turn).toBe("blue");
    expect(s.baseQueue).toEqual([]);
  });
  it("队长手牌用尽只结束技能，轮到下一方时才检查无动作", () => {
    const s = fixture(),
      tile = give(s, "red", 2);
    const r = step(s, { type: "place", tileId: tile.id, target: "T1" });
    expect(r.phase).toBe("turn");
    expect(r.turn).toBe("blue");
    expect(r.result).toBeNull();
  });
  it("手牌已满且所有牌都无法放置时，供应非空也正常结算", () => {
    const s = fixture();
    emptyHand(s, "blue");
    put(s, "B1", "red", 7);
    put(s, "B2", "red", 6);
    for (const t of [1, 2, 2, 2, 3, 3, 3, 5] as const) give(s, "blue", t);
    const red = give(s, "red", 1);
    const r = step(s, { type: "place", tileId: red.id, target: "T1" });
    const resolved = r.phase === "troop" ? step(r, { type: "skip" }) : r;
    expect(resolved.result).toMatchObject({
      reason: "no-actions",
      winner: "red",
    });
  });
  it("无目标的铁巨人和机器人自动略过；不会卡在空效果", () => {
    const s = fixture(),
      iron = give(s, "red", 3);
    const r = step(s, { type: "place", tileId: iron.id, target: "T1" });
    expect(r.turn).toBe("blue");
    expect(r.troopEffect).toBeNull();
  });
  it("拒绝重复、缺失棋子、未知版本、错误地图键和伪造队列", () => {
    const { s } = chain();
    const malformed: Array<(s: GameState) => void> = [
      (s) => {
        s.schemaVersion = 2 as 1;
      },
      (s) => {
        s.players.red.hand.push(structuredClone(s.players.blue.hand[0]));
      },
      (s) => {
        s.players.blue.supply.pop();
      },
      (s) => {
        delete s.board.T1;
      },
      (s) => {
        s.baseQueue[1].sequence = s.baseQueue[0].sequence;
      },
      (s) => {
        s.baseQueue[0].sourceTileId = "not-a-tile";
      },
      (s) => {
        s.troopEffect = {
          kind: "draw-one",
          sourceTileId: s.baseQueue[0].sourceTileId,
          sourceBase: "S1",
        };
      },
    ];
    for (const mutate of malformed) {
      const value = structuredClone(s);
      mutate(value);
      expect(() => restoreGame(value)).toThrow(RuleError);
    }
    expect(() => restoreGame({ ...s, extra: "unexpected" })).toThrow("快照");
  });
  it("服务器使用加密随机源；初始化与合法动作可以通过服务端入口执行", () => {
    const s = createAuthoritativeGame();
    expect(loadAuthoritativeGame(JSON.parse(serializeGame(s)))).toEqual(s);
    const r = applyAuthoritativeAction(s, s.turn, { type: "draw" });
    expect(r.revision).toBe(1);
    expect(viewForSeat(r, s.turn).players[s.turn].handCount).toBe(5);
    expect(() =>
      applyAuthoritativeAction(s, s.turn, { type: "draw", seed: 1 }),
    ).toThrow("格式");
  });
  it("错误随机源被拒绝且不会部分修改原对局", () => {
    expect(() => createGame(() => -1)).toThrow("随机源");
    let s = fixture();
    const tile = give(s, "red", 5);
    s = step(s, { type: "place", tileId: tile.id, target: "T1" });
    const before = serializeGame(s);
    expect(() => step(s, { type: "resolve" }, (upper) => upper)).toThrow(
      "随机源",
    );
    expect(serializeGame(s)).toBe(before);
  });
  it("来源已返还到手牌的队列事件保留在服务端，但不泄漏到对手视图", () => {
    const { s, b } = chain();
    const next = step(s, { type: "resolve", target: "S1" });
    expect(next.baseQueue[0].sourceTileId).toBe(b.id);
    expect(JSON.stringify(playerView(next, "blue"))).not.toContain(b.id);
    expect(restoreGame(JSON.parse(serializeGame(next)))).toEqual(next);
  });
});

function choose(state: GameState, random: (upper: number) => number): Action {
  const legal = legalActions(state, state.turn);
  const available = legal.placements.flatMap((p) =>
    p.targets.map((target) => ({
      type: "place" as const,
      tileId: p.tileId,
      target,
    })),
  );
  const headquarters = available.find(
    (a) => a.target === (state.turn === "red" ? "HB" : "HR"),
  );
  if (headquarters) return headquarters;
  if (state.phase === "turn") {
    if (legal.draw && (!available.length || random(100) < 30))
      return { type: "draw" };
    return available[random(available.length)];
  }
  const effect = legal.effect!;
  if (effect.kind === "captain")
    return available.length && random(100) < 85
      ? available[random(available.length)]
      : { type: "skip" };
  if (random(100) < (effect.kind === "return-own" ? 80 : 15))
    return { type: "skip" };
  return effect.targets.length
    ? { type: "resolve", target: effect.targets[random(effect.targets.length)] }
    : { type: "resolve" };
}
describe("完整对局的状态守恒与可恢复性", () => {
  for (let seed = 1; seed <= 64; seed++)
    it(`固定随机场景 ${seed}：从洗牌到终局`, () => {
      const random = seeded(seed);
      let s = createGame(random, { mode: seed % 2 ? "normal" : "beginner" }),
        steps = 0;
      while (s.phase !== "finished" && steps < 1000) {
        const before = serializeGame(s),
          next = applyAction(s, s.turn, choose(s, random), random);
        expect(serializeGame(s)).toBe(before);
        expect(next.revision).toBe(s.revision + 1);
        // Restoring each transition independently checks all 48 tile instances, phase and queue validity.
        s = restoreGame(JSON.parse(serializeGame(next)));
        expect(s.players.red.hand.length).toBeLessThanOrEqual(8);
        expect(s.players.blue.hand.length).toBeLessThanOrEqual(8);
        for (const color of ["red", "blue"] as const) {
          const json = JSON.stringify(playerView(s, color));
          for (const hidden of [
            ...s.players[other(color)].hand,
            ...s.players.red.supply,
            ...s.players.blue.supply,
            ...s.players.red.removed,
            ...s.players.blue.removed,
          ])
            expect(json).not.toContain(hidden.id);
        }
        steps++;
      }
      expect(steps).toBeLessThan(1000);
      expect(s.result).not.toBeNull();
      expect(s.baseQueue).toEqual([]);
      expect(s.troopEffect).toBeNull();
      expect(legalActions(s, s.turn)).toEqual({
        draw: false,
        placements: [],
        effect: null,
      });
      expect(() => applyAction(s, s.turn, { type: "draw" }, random)).toThrow(
        "已经结束",
      );
    });
});
