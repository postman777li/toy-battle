import {
  BOARD,
  COLORS,
  MAP_ID,
  RULESET_ID,
  RULES,
  actionSchema,
  fail,
  makeDeck,
  other,
  sample,
  type Color,
  type GameState,
  type RandomInt,
  type Tile,
  type TroopEffect,
} from "./model";
import {
  assertPlacement,
  checkpoint,
  drawCount,
  finish,
  removeTargets,
  returnTargets,
  settle,
} from "./rules";

function shuffle(deck: Tile[], random: RandomInt): Tile[] {
  for (let i = deck.length - 1; i > 0; i--) {
    const j = sample(random, i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}
export function createGame(
  random: RandomInt,
  options: { mode?: "normal" | "beginner" } = {},
): GameState {
  if (
    options.mode !== undefined &&
    !["normal", "beginner"].includes(options.mode)
  )
    fail("INVALID_MODE", "不支持的游戏模式。");
  const turn = COLORS[sample(random, 2)];
  const player = (color: Color) => {
    const deck = shuffle(makeDeck(color), random),
      removed = deck.splice(0, RULES.removedWithoutInspection),
      hand = deck.splice(
        0,
        color === turn
          ? RULES.startingHands.firstPlayer
          : RULES.startingHands.secondPlayer,
      );
    return { removed, hand, supply: deck };
  };
  return {
    schemaVersion: 1,
    rulesetId: RULESET_ID,
    mapId: MAP_ID,
    mode: options.mode ?? "normal",
    revision: 0,
    turn,
    turnNumber: 1,
    phase: "turn",
    players: { red: player("red"), blue: player("blue") },
    board: Object.fromEntries(BOARD.nodes.map((n) => [n.id, []])),
    discard: [],
    claims: Object.fromEntries(BOARD.regions.map((r) => [r.id, null])),
    troopEffect: null,
    baseQueue: [],
    eventSequence: 0,
    result: null,
  };
}
function draw(state: GameState, amount: number) {
  const p = state.players[state.turn];
  p.hand.push(...p.supply.splice(0, drawCount(state, state.turn, amount)));
}
function place(state: GameState, tileId: string, target: string) {
  const p = state.players[state.turn],
    index = p.hand.findIndex((t) => t.id === tileId);
  if (index < 0) fail("TILE_NOT_IN_HAND", "该士兵不在你的手牌中。");
  const tile = p.hand[index];
  assertPlacement(state, state.turn, tile, target);
  p.hand.splice(index, 1);
  state.board[target].push(tile);
  state.troopEffect = null;
  const node = BOARD.nodes.find((n) => n.id === target)!;
  if (node.kind === "headquarters") {
    finish(state, state.turn, "headquarters");
    return;
  }
  if (node.kind === "special" && state.mode === "normal")
    state.baseQueue.push({
      sourceTileId: tile.id,
      sourceBase: target,
      sequence: ++state.eventSequence,
    });
  checkpoint(state);
  if (state.phase === "finished") return;
  const kind: Partial<Record<string, TroopEffect["kind"]>> = {
    1: "draw-two",
    2: "captain",
    3: "remove-enemy",
    5: "discard-random",
    6: "draw-one",
  };
  if (kind[tile.type])
    state.troopEffect = {
      kind: kind[tile.type]!,
      sourceTileId: tile.id,
      sourceBase: target,
    };
  settle(state);
}
function resolveEffect(
  state: GameState,
  target: string | undefined,
  random: RandomInt,
) {
  if (state.phase === "base") {
    if (!target || !returnTargets(state).includes(target))
      fail(
        "INVALID_EFFECT_TARGET",
        "只能拿回另一个己方可见顶层士兵，且手牌不能已满。",
      );
    state.baseQueue.shift();
    state.players[state.turn].hand.push(state.board[target].pop()!);
    checkpoint(state);
    settle(state);
    return;
  }
  if (state.phase !== "troop" || !state.troopEffect)
    fail("NO_EFFECT", "当前没有待处理的士兵效果。");
  const effect = state.troopEffect;
  if (effect.kind === "captain")
    fail("CAPTAIN_REQUIRES_PLACEMENT", "队长效果请选择追加放置或放弃。");
  if (effect.kind === "remove-enemy") {
    if (!target || !removeTargets(state, effect).includes(target))
      fail("INVALID_EFFECT_TARGET", "只能弃掉相邻基地的可见敌兵。");
    state.discard.push(state.board[target].pop()!);
    checkpoint(state);
  } else {
    if (target !== undefined)
      fail("UNEXPECTED_TARGET", "这个效果不能指定目标。");
    if (effect.kind === "draw-one" || effect.kind === "draw-two")
      draw(state, effect.kind === "draw-one" ? 1 : 2);
    else {
      const enemy = state.players[other(state.turn)];
      if (enemy.hand.length)
        state.discard.push(
          ...enemy.hand.splice(sample(random, enemy.hand.length), 1),
        );
    }
  }
  state.troopEffect = null;
  settle(state);
}
/** Immutable transition. State and random outcomes must stay on the authoritative server. */
export function applyAction(
  current: GameState,
  actor: Color,
  raw: unknown,
  random: RandomInt,
): GameState {
  if (current.phase === "finished") fail("GAME_FINISHED", "对局已经结束。");
  if (actor !== current.turn) fail("NOT_YOUR_TURN", "当前不是你的行动。");
  const parsed = actionSchema.safeParse(raw);
  if (!parsed.success) fail("INVALID_ACTION", "操作格式不正确。");
  const action = parsed.data,
    state = structuredClone(current);
  if (action.type === "draw") {
    if (state.phase !== "turn") fail("EFFECT_PENDING", "请先处理当前效果。");
    if (!drawCount(state, state.turn))
      fail("CANNOT_DRAW", "供应为空或手牌已满。");
    draw(state, RULES.normalDrawCount);
    settle(state);
  } else if (action.type === "place") {
    if (
      state.phase !== "turn" &&
      !(state.phase === "troop" && state.troopEffect?.kind === "captain")
    )
      fail("EFFECT_PENDING", "当前不能放置，请先处理效果。");
    place(state, action.tileId, action.target);
  } else if (action.type === "resolve")
    resolveEffect(state, action.target, random);
  else {
    if (state.phase === "troop") state.troopEffect = null;
    else if (state.phase === "base") state.baseQueue.shift();
    else fail("CANNOT_SKIP_TURN", "正常回合不能跳过。");
    settle(state);
  }
  state.revision++;
  return state;
}
