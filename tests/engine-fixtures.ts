import {
  createGame,
  makeDeck,
  other,
  applyAction,
  type Action,
  type Color,
  type GameState,
  type Tile,
  type UnitType,
} from "../engine/src";

export function fixture(mode: "normal" | "beginner" = "beginner"): GameState {
  const s = createGame(() => 0, { mode });
  s.turn = "red";
  for (const color of ["red", "blue"] as const) {
    const deck = makeDeck(color);
    const removed = deck.filter((t) =>
      (color === "red"
        ? [`${color}-7-2`, `${color}-7-3`, `${color}-wild-2`, `${color}-wild-3`]
        : [`${color}-1-2`, `${color}-1-3`, `${color}-6-2`, `${color}-6-3`]
      ).includes(t.id),
    );
    s.players[color] = {
      hand: [],
      supply: deck.filter((t) => !removed.includes(t)),
      removed,
    };
  }
  give(s, "blue", 7);
  return s;
}
export function take(s: GameState, color: Color, type?: UnitType): Tile {
  const p = s.players[color],
    index = type === undefined ? 0 : p.supply.findIndex((t) => t.type === type);
  if (index < 0 || !p.supply.length)
    throw new Error(`Fixture exhausted ${color} ${type}`);
  return p.supply.splice(index, 1)[0];
}
export function give(s: GameState, color: Color, type?: UnitType): Tile {
  const tile = take(s, color, type);
  s.players[color].hand.push(tile);
  return tile;
}
export function put(
  s: GameState,
  id: string,
  color: Color,
  type?: UnitType,
): Tile {
  const tile = take(s, color, type);
  s.board[id].push(tile);
  return tile;
}
export function occupy(s: GameState, ids: string[], color: Color = "red") {
  ids.forEach((id) => put(s, id, color));
}
export function fill(s: GameState, color: Color, n: number) {
  while (s.players[color].hand.length < n) give(s, color);
}
export function emptySupply(s: GameState, color: Color, leave = 0) {
  s.discard.push(...s.players[color].supply.splice(leave));
}
export function emptyHand(s: GameState, color: Color) {
  s.discard.push(...s.players[color].hand.splice(0));
}
export const step = (
  s: GameState,
  a: Action,
  random: (upper: number) => number = () => 0,
) => applyAction(s, s.turn, a, random);
export function nextRed(s: GameState) {
  if (s.turn !== "red") return step(s, { type: "draw" });
  return s;
}
export function chain() {
  let s = fixture("normal");
  occupy(s, ["T1", "U1"]);
  const a = give(s, "red", 2),
    b = give(s, "red", 2),
    last = give(s, "red", 7);
  s = step(s, { type: "place", tileId: a.id, target: "S1" });
  s = step(s, { type: "place", tileId: b.id, target: "S1" });
  s = step(s, { type: "place", tileId: last.id, target: "M1" });
  return { s, a, b, last };
}
export function seeded(seed: number) {
  let value = seed >>> 0;
  return (upper: number) => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return Math.floor((value / 4294967296) * upper);
  };
}
