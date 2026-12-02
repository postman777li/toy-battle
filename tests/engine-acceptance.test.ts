import { describe, expect, it } from "vitest";
import cases from "../docs/rule-acceptance-cases.json";
import {
  BOARD,
  COLORS,
  UNIT_TYPES,
  applyAction,
  createGame,
  legalActions,
  makeDeck,
  medalCount,
  neighbors,
  placementError,
  playerView,
  restoreGame,
  serializeGame,
  top,
  type GameState,
} from "../engine/src";
import {
  chain,
  emptyHand,
  emptySupply,
  fill,
  fixture,
  give,
  nextRed,
  occupy,
  put,
  step,
} from "./engine-fixtures";

const checks: Record<string, () => void> = {
  "SETUP-01": () => {
    for (const first of [0, 1]) {
      let call = 0;
      const s = createGame((upper) => (call++ === 0 ? first : upper - 1));
      expect(s.turn).toBe(COLORS[first]);
      for (const c of COLORS) {
        const p = s.players[c],
          all = [...p.hand, ...p.supply, ...p.removed];
        expect(all).toHaveLength(24);
        expect(p.removed).toHaveLength(4);
        expect(p.hand).toHaveLength(c === s.turn ? 3 : 4);
        expect(p.supply).toHaveLength(c === s.turn ? 17 : 16);
        for (const type of UNIT_TYPES)
          expect(all.filter((t) => t.type === type)).toHaveLength(3);
      }
      expect(restoreGame(JSON.parse(serializeGame(s)))).toEqual(s);
    }
  },
  "DRAW-01": () => {
    for (const n of [6, 7]) {
      const s = fixture();
      fill(s, "red", n);
      const before = s.players.red.supply.length,
        r = step(s, { type: "draw" });
      expect(r.players.red.hand).toHaveLength(8);
      expect(r.players.red.supply).toHaveLength(before - (8 - n));
      expect(r.turn).toBe("blue");
      expect(s.players.red.hand).toHaveLength(n);
    }
    const s = fixture();
    emptySupply(s, "red", 1);
    expect(step(s, { type: "draw" }).players.red.hand).toHaveLength(1);
  },
  "DRAW-02": () => {
    const full = fixture();
    fill(full, "red", 8);
    expect(() => step(full, { type: "draw" })).toThrow("手牌已满");
    const empty = fixture();
    give(empty, "red", 7);
    emptySupply(empty, "red");
    const before = serializeGame(empty);
    expect(() => step(empty, { type: "draw" })).toThrow("供应为空");
    expect(serializeGame(empty)).toBe(before);
    expect(empty.discard.length).toBeGreaterThan(0);
  },
  "PLACE-01": () => {
    const s = fixture(),
      red = give(s, "red", 7);
    expect(
      legalActions(s, "red").placements.find((p) => p.tileId === red.id)
        ?.targets,
    ).toEqual(["T1", "T2"]);
    s.turn = "blue";
    expect(legalActions(s, "blue").placements[0].targets).toEqual(["B1", "B2"]);
  },
  "PLACE-02": () => {
    const s = fixture(),
      tile = give(s, "red", 7);
    put(s, "T1", "red");
    put(s, "U1", "blue", 1);
    expect(placementError(s, "red", tile, "U1")).toBeNull();
    expect(placementError(s, "red", tile, "M1")).toBe("NOT_CONNECTED");
    s.discard.push(...s.board.U1.splice(0));
    expect(placementError(s, "red", tile, "M1")).toBe("NOT_CONNECTED");
    put(s, "U1", "red");
    expect(placementError(s, "red", tile, "M1")).toBeNull();
  },
  "PLACE-03": () => {
    const s = fixture(),
      one = give(s, "red", 1),
      two = give(s, "red", 2);
    put(s, "T1", "red", 7);
    put(s, "T2", "blue", 1);
    expect(
      top(step(s, { type: "place", tileId: one.id, target: "T1" }), "T1")!.id,
    ).toBe(one.id);
    expect(placementError(s, "red", two, "T2")).toBeNull();
    put(s, "T2", "blue", 2);
    expect(placementError(s, "red", two, "T2")).toBe("INSUFFICIENT_POWER");
  },
  "PLACE-04": () => {
    for (const [enemy, own, allowed] of [
      [7, 7, false],
      ["wild", "wild", true],
      ["wild", 1, true],
      [7, "wild", true],
    ] as const) {
      const s = fixture();
      put(s, "T1", "blue", enemy);
      const tile = give(s, "red", own);
      expect(placementError(s, "red", tile, "T1") === null).toBe(allowed);
    }
  },
  "PLACE-05": () => {
    const s = fixture();
    for (const type of [7, 4, "wild"] as const) {
      const tile = give(s, "red", type);
      expect(placementError(s, "red", tile, "HR")).toBe("OWN_HEADQUARTERS");
      expect(placementError(s, "red", tile, "HB")).toBe("NOT_CONNECTED");
    }
    occupy(s, ["T1", "U1", "M1", "L1", "B1"]);
    const hook = s.players.red.hand.find((t) => t.type === 4)!;
    expect(placementError(s, "red", hook, "HB")).toBeNull();
  },
  "PLACE-06": () => {
    const s = fixture();
    for (let i = 0; i < 10; i++) put(s, "T1", "red");
    const tile = give(s, "red", 7),
      old = s.board.T1.map((t) => t.id);
    const r = step(s, { type: "place", tileId: tile.id, target: "T1" });
    expect(r.board.T1.map((t) => t.id)).toEqual([...old, tile.id]);
    expect(top(r, "T1")?.color).toBe("red");
  },
  "UNIT-01": () => {
    let s = fixture();
    const tile = give(s, "red", 1);
    fill(s, "red", 8);
    s = step(s, { type: "place", tileId: tile.id, target: "T1" });
    expect(s.phase).toBe("troop");
    expect(s.players.red.hand).toHaveLength(7);
    s = step(s, { type: "resolve" });
    expect(s.players.red.hand).toHaveLength(8);
    expect(s.turn).toBe("blue");
  },
  "UNIT-02": () => {
    let s = fixture();
    const troops = [
      give(s, "red", 2),
      give(s, "red", 2),
      give(s, "red", 2),
      give(s, "red", 7),
    ];
    for (const [i, target] of ["T1", "U1", "M1", "L1"].entries()) {
      s = step(s, { type: "place", tileId: troops[i].id, target });
      if (i < 3) {
        expect(s.turn).toBe("red");
        expect(s.troopEffect?.kind).toBe("captain");
        expect(s.turnNumber).toBe(1);
      }
    }
    expect(s.turn).toBe("blue");
    expect(s.turnNumber).toBe(2);
  },
  "UNIT-03": () => {
    let s = fixture();
    put(s, "T1", "red");
    put(s, "M1", "red", 7);
    const enemy = put(s, "M1", "blue", 7);
    put(s, "M3", "blue", 1);
    const tile = give(s, "red", 3);
    s = step(s, { type: "place", tileId: tile.id, target: "U1" });
    expect(() => step(s, { type: "resolve", target: "M3" })).toThrow("相邻");
    s = step(s, { type: "resolve", target: "M1" });
    expect(s.discard.at(-1)?.id).toBe(enemy.id);
    expect(top(s, "M1")?.color).toBe("red");
    expect(s.board.M1).toHaveLength(1);
    expect(s.troopEffect).toBeNull();
  },
  "UNIT-04": () => {
    const s = fixture(),
      tile = give(s, "red", 4);
    put(s, "S4", "blue", 5);
    expect(placementError(s, "red", tile, "M3")).toBeNull();
    expect(placementError(s, "red", tile, "S4")).toBe("INSUFFICIENT_POWER");
    expect(
      top(step(s, { type: "place", tileId: tile.id, target: "M3" }), "M3")?.id,
    ).toBe(tile.id);
  },
  "UNIT-05": () => {
    let s = fixture();
    emptyHand(s, "blue");
    const targets = [
        give(s, "blue", 1),
        give(s, "blue", 2),
        give(s, "blue", 7),
      ],
      tile = give(s, "red", 5);
    s = step(s, { type: "place", tileId: tile.id, target: "T1" });
    expect(() => step(s, { type: "resolve", target: targets[0].id })).toThrow(
      "不能指定",
    );
    let bound = 0;
    s = step(s, { type: "resolve" }, (upper) => {
      bound = upper;
      return upper - 1;
    });
    expect(bound).toBe(3);
    expect(s.discard.at(-1)?.id).toBe(targets[2].id);
    const view = JSON.stringify(playerView(s, "red"));
    for (const t of targets.slice(0, 2)) expect(view).not.toContain(t.id);
    expect(view).toContain(targets[2].id);
    const empty = fixture();
    emptyHand(empty, "blue");
    const robot = give(empty, "red", 5);
    expect(
      step(empty, { type: "place", tileId: robot.id, target: "T1" })
        .troopEffect,
    ).toBeNull();
  },
  "UNIT-06": () => {
    let s = fixture();
    const tile = give(s, "red", 6);
    s = step(s, { type: "place", tileId: tile.id, target: "T1" });
    const n = s.players.red.hand.length;
    s = step(s, { type: "resolve" });
    expect(s.players.red.hand).toHaveLength(n + 1);
    const empty = fixture(),
      star = give(empty, "red", 6);
    emptySupply(empty, "red");
    expect(
      step(empty, { type: "place", tileId: star.id, target: "T1" }).troopEffect,
    ).toBeNull();
  },
  "UNIT-07": () => {
    for (const type of [7, "wild"] as const) {
      const s = fixture(),
        tile = give(s, "red", type);
      const r = step(s, { type: "place", tileId: tile.id, target: "T1" });
      expect(r.troopEffect).toBeNull();
      expect(r.turn).toBe("blue");
      expect(placementError(s, "red", tile, "M3")).toBe("NOT_CONNECTED");
    }
  },
  "BASE-01": () => {
    let s = fixture("normal");
    occupy(s, ["T1", "U1"]);
    put(s, "M1", "red");
    put(s, "M1", "blue", 7);
    put(s, "M3", "blue", 7);
    const tile = give(s, "red", 7);
    s = step(s, { type: "place", tileId: tile.id, target: "S1" });
    expect(s.phase).toBe("base");
    for (const target of ["S1", "M1", "M3"])
      expect(() => step(s, { type: "resolve", target })).toThrow("可见顶层");
    const returned = top(s, "U1")!;
    s = step(s, { type: "resolve", target: "U1" });
    expect(s.players.red.hand.some((t) => t.id === returned.id)).toBe(true);
    expect(s.board.U1).toHaveLength(0);
  },
  "BASE-02": () => {
    let s = fixture("normal");
    occupy(s, ["T1", "U1"]);
    const tile = give(s, "red", 1);
    fill(s, "red", 8);
    s = step(s, { type: "place", tileId: tile.id, target: "S1" });
    s = step(s, { type: "resolve" });
    expect(s.players.red.hand).toHaveLength(8);
    expect(s.baseQueue).toHaveLength(0);
    expect(s.turn).toBe("blue");
    let r = fixture("normal");
    put(r, "T1", "red");
    put(r, "U1", "blue", 7);
    put(r, "U1", "red");
    const source = give(r, "red", 7);
    r = step(r, { type: "place", tileId: source.id, target: "S1" });
    r = step(r, { type: "resolve", target: "U1" });
    expect(r.board.U1).toHaveLength(1);
    expect(top(r, "U1")?.color).toBe("blue");
  },
  "BASE-03": () => {
    const s = fixture();
    occupy(s, ["S4", "L2"]);
    const normal = give(s, "red", 7),
      hook = give(s, "red", 4);
    expect(placementError(s, "red", normal, "S4")).toBe("NOT_CONNECTED");
    expect(placementError(s, "red", normal, "M3")).toBe("NOT_CONNECTED");
    const r = step(s, { type: "place", tileId: hook.id, target: "M3" });
    expect(r.claims.SE).toBe("red");
    expect(top(r, "S4")?.color).toBe("red");
  },
  "BASE-04": () => {
    let s = fixture("normal");
    occupy(s, ["T1", "U1"]);
    const captain = give(s, "red", 2),
      bones = give(s, "red", 1);
    s = step(s, { type: "place", tileId: captain.id, target: "S1" });
    expect(s.phase).toBe("troop");
    s = step(s, { type: "place", tileId: bones.id, target: "M1" });
    expect(s.troopEffect?.kind).toBe("draw-two");
    expect(() => step(s, { type: "resolve", target: "U1" })).toThrow(
      "不能指定",
    );
    s = step(s, { type: "skip" });
    expect(s.phase).toBe("base");
    s = step(s, { type: "skip" });
    expect(s.turn).toBe("blue");
  },
  "REGION-01": () => {
    const s = fixture();
    occupy(s, ["T1", "U1", "U2", "T2"]);
    const tile = give(s, "red", 4),
      r = step(s, { type: "place", tileId: tile.id, target: "M2" });
    expect(r.claims.N).toBe("red");
    expect(r.board.HR).toEqual([]);
    expect(medalCount(r, "red")).toBe(3);
  },
  "REGION-02": () => {
    let s = fixture();
    occupy(s, ["U1", "M1", "L1"]);
    const a = give(s, "red", 4),
      b = give(s, "red", 4);
    s = step(s, { type: "place", tileId: a.id, target: "T2" });
    expect(s.claims.MW).toBeNull();
    expect(neighbors("M1")).not.toContain("M2");
    s = nextRed(s);
    s = step(s, { type: "place", tileId: b.id, target: "M2" });
    expect(s.claims.MW).toBe("red");
    expect(medalCount(s, "red")).toBe(2);
  },
  "REGION-03": () => {
    let s = fixture("normal");
    occupy(s, ["U1", "M1", "L1", "U2", "L2", "M3"]);
    const a = give(s, "red", 4),
      b = give(s, "red", 4);
    s = step(s, { type: "place", tileId: a.id, target: "M2" });
    expect(s.claims).toMatchObject({ MW: "red", ME: "red" });
    expect(medalCount(s, "red")).toBe(4);
    s = nextRed(s);
    s = step(s, { type: "place", tileId: b.id, target: "S3" });
    s = step(s, { type: "resolve", target: "M2" });
    expect(medalCount(s, "red")).toBe(5);
    s = nextRed(s);
    s = step(s, { type: "place", tileId: a.id, target: "M2" });
    expect(medalCount(s, "red")).toBe(5);
  },
  "REGION-04": () => {
    let s = fixture("normal");
    occupy(s, ["U1", "S1"], "blue");
    put(s, "M1", "blue", 7);
    put(s, "M1", "red", 7);
    const tile = give(s, "red", 4);
    s = step(s, { type: "place", tileId: tile.id, target: "S2" });
    s = step(s, { type: "resolve", target: "M1" });
    expect(s.claims.NW).toBe("blue");
    let r = fixture();
    occupy(r, ["T1", "U1", "S1"]);
    put(r, "M1", "red", 7);
    put(r, "M1", "blue", 7);
    const iron = give(r, "red", 3);
    r = step(r, { type: "place", tileId: iron.id, target: "U1" });
    r = step(r, { type: "resolve", target: "M1" });
    expect(r.claims.NW).toBe("red");
  },
  "WIN-01": () => {
    const s = fixture("normal");
    occupy(s, ["T1", "U1", "M1", "L1", "B1"]);
    const tile = give(s, "red", 5),
      before = structuredClone(s.players.blue.hand),
      r = step(s, { type: "place", tileId: tile.id, target: "HB" });
    expect(r.result).toEqual({
      winner: "red",
      loser: "blue",
      reason: "headquarters",
    });
    expect(r.players.blue.hand).toEqual(before);
    expect(r.baseQueue).toEqual([]);
    expect(r.troopEffect).toBeNull();
  },
  "WIN-02": () => {
    const s = fixture("normal");
    Object.assign(s.claims, { N: "red", MW: "red", NW: "red" });
    occupy(s, ["T2", "U2", "M3", "L2"]);
    const tile = give(s, "red", 2);
    give(s, "red", 7);
    const r = step(s, { type: "place", tileId: tile.id, target: "S4" });
    expect(medalCount(r, "red")).toBe(7);
    expect(r.result?.reason).toBe("medals");
    expect(r.baseQueue).toEqual([]);
    expect(r.troopEffect).toBeNull();
  },
  "WIN-03": () => {
    for (const blueWins of [false, true]) {
      const s = fixture();
      emptyHand(s, "blue");
      emptySupply(s, "blue");
      Object.assign(
        s.claims,
        blueWins ? { N: "blue", NW: "red" } : { NW: "red", NE: "blue" },
      );
      const tile = give(s, "red", 7),
        r = step(s, { type: "place", tileId: tile.id, target: "T1" });
      expect(r.result?.reason).toBe("no-actions");
      expect(r.result?.winner).toBe(blueWins ? "blue" : "red");
    }
  },
  "WIN-04": () => {
    for (const supplyEmpty of [false, true]) {
      const s = fixture();
      if (supplyEmpty) emptySupply(s, "blue");
      else emptyHand(s, "blue");
      const tile = give(s, "red", 7),
        r = step(s, { type: "place", tileId: tile.id, target: "T1" });
      expect(r.phase).toBe("turn");
      expect(r.result).toBeNull();
      const legal = legalActions(r, "blue");
      expect(legal.draw || legal.placements.length > 0).toBe(true);
    }
  },
  "SYNC-01": () => {
    const { s } = chain();
    const restored = restoreGame(JSON.parse(serializeGame(s)));
    expect(restored).toEqual(s);
    expect(restored.board.S1).toHaveLength(2);
    expect(restored.baseQueue).toHaveLength(2);
    expect(step(restored, { type: "skip" })).toEqual(step(s, { type: "skip" }));
    const view = playerView(s, "red"),
      json = JSON.stringify(view);
    for (const tile of [
      ...s.players.blue.hand,
      ...s.players.red.supply,
      ...s.players.blue.supply,
      ...s.players.red.removed,
      ...s.players.blue.removed,
    ])
      expect(json).not.toContain(tile.id);
    expect(view.players.blue.hand).toBeUndefined();
    view.board.S1.pop();
    expect(s.board.S1).toHaveLength(2);
  },
  "CHAIN-01": () => {
    const { s, a, b } = chain();
    expect(s.phase).toBe("base");
    expect(s.baseQueue.map((e) => e.sourceTileId)).toEqual([a.id, b.id]);
    expect(s.baseQueue.map((e) => e.sequence)).toEqual([1, 2]);
    expect(top(s, "S1")?.id).toBe(b.id);
    const r = step(s, { type: "skip" });
    expect(r.baseQueue[0].sourceTileId).toBe(b.id);
    expect(r.turn).toBe("red");
  },
  "CHAIN-02": () => {
    let { s, a, b } = chain();
    expect(legalActions(s, "red").effect?.targets).toContain("S1");
    s = step(s, { type: "resolve", target: "S1" });
    expect(s.players.red.hand.some((t) => t.id === b.id)).toBe(true);
    expect(s.baseQueue[0].sourceTileId).toBe(b.id);
    expect(top(s, "S1")?.id).toBe(a.id);
    expect(legalActions(s, "red").effect?.targets).toContain("S1");
    s = step(s, { type: "resolve", target: "S1" });
    expect(s.players.red.hand.map((t) => t.id)).toEqual([b.id, a.id]);
    expect(s.baseQueue).toEqual([]);
    expect(s.turn).toBe("blue");
  },
  "CHAIN-03": () => {
    let s = fixture("normal");
    Object.assign(s.claims, { N: "blue", MW: "blue", NE: "blue" });
    occupy(s, ["T2", "U2", "M3"]);
    occupy(s, ["U1", "S1"], "blue");
    put(s, "M1", "blue", 7);
    put(s, "M1", "red", 7);
    const captain = give(s, "red", 2),
      hook = give(s, "red", 4);
    s = step(s, { type: "place", tileId: captain.id, target: "S2" });
    s = step(s, { type: "place", tileId: hook.id, target: "S4" });
    expect(s.baseQueue).toHaveLength(2);
    expect(() => step(s, { type: "resolve", target: "U1" })).toThrow(
      "可见顶层",
    );
    s = step(s, { type: "resolve", target: "M1" });
    expect(s.result).toEqual({
      winner: "blue",
      loser: "red",
      reason: "medals",
    });
    expect(s.baseQueue).toEqual([]);
    expect(() => step(s, { type: "skip" })).toThrow("已经结束");
  },
};
describe("冻结规则32项验收", () => {
  it("每个冻结场景都有独立可执行断言", () => {
    expect(Object.keys(checks).sort()).toEqual(cases.map((c) => c.id).sort());
    expect(cases).toHaveLength(32);
  });
  for (const c of cases) it(`${c.id} ${c.expectation}`, checks[c.id]);
});
