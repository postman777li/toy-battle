import {
  BASE_IDS,
  BOARD,
  COLORS,
  NODE_IDS,
  fail,
  makeDeck,
  stateSchema,
  type Color,
  type GameState,
} from "./model";
import {
  drawCount,
  legalActions,
  medalCount,
  placements,
  returnTargets,
  top,
  troopUsable,
} from "./rules";

export function restoreGame(raw: unknown): GameState {
  const parsed = stateSchema.safeParse(raw);
  if (!parsed.success) fail("INVALID_SNAPSHOT", "对局快照格式或版本不支持。");
  const state = parsed.data;
  const sameKeys = (record: Record<string, unknown>, keys: string[]) =>
    Object.keys(record).sort().join(",") === [...keys].sort().join(",");
  if (
    !sameKeys(state.board, NODE_IDS) ||
    !sameKeys(
      state.claims,
      BOARD.regions.map((r) => r.id),
    )
  )
    fail("INVALID_SNAPSHOT", "快照地图节点或地区不完整。");
  const expected = new Map(
    COLORS.flatMap((c) => makeDeck(c)).map((t) => [t.id, t]),
  );
  const all = [
    ...Object.values(state.board).flat(),
    ...state.discard,
    ...COLORS.flatMap((c) => [
      ...state.players[c].hand,
      ...state.players[c].supply,
      ...state.players[c].removed,
    ]),
  ];
  const seen = new Set<string>();
  for (const tile of all) {
    const ref = expected.get(tile.id);
    if (
      !ref ||
      seen.has(tile.id) ||
      ref.color !== tile.color ||
      ref.type !== tile.type
    )
      fail("INVALID_SNAPSHOT", "快照包含重复或错误棋子。");
    seen.add(tile.id);
  }
  if (seen.size !== expected.size) fail("INVALID_SNAPSHOT", "快照缺少棋子。");
  for (const c of COLORS)
    for (const tile of [
      ...state.players[c].hand,
      ...state.players[c].supply,
      ...state.players[c].removed,
    ])
      if (tile.color !== c)
        fail("INVALID_SNAPSHOT", "快照手牌或供应归属错误。");
  if (
    (state.phase === "finished") !== Boolean(state.result) ||
    (state.result?.winner === state.result?.loser && state.result !== null && state.result.reason !== "agreed-draw")
  )
    fail("INVALID_SNAPSHOT", "快照终局状态不一致。");
  if (
    (state.phase === "troop") !== Boolean(state.troopEffect) ||
    (state.phase === "base" && !state.baseQueue.length) ||
    (state.phase === "turn" && state.baseQueue.length) ||
    (state.phase === "finished" && state.baseQueue.length)
  )
    fail("INVALID_SNAPSHOT", "快照效果阶段不一致。");
  let previous = 0;
  for (const event of state.baseQueue) {
    if (
      event.sequence <= previous ||
      event.sequence > state.eventSequence ||
      BOARD.nodes.find((n) => n.id === event.sourceBase)?.kind !== "special" ||
      expected.get(event.sourceTileId)?.color !== state.turn
    )
      fail("INVALID_SNAPSHOT", "基地队列来源或顺序无效。");
    previous = event.sequence;
  }
  if (state.mode === "beginner" && state.baseQueue.length)
    fail("INVALID_SNAPSHOT", "新手模式不能包含基地效果。");
  if (state.troopEffect) {
    const e = state.troopEffect,
      tile = expected.get(e.sourceTileId);
    const kinds: Record<string, string> = {
      1: "draw-two",
      2: "captain",
      3: "remove-enemy",
      5: "discard-random",
      6: "draw-one",
    };
    if (
      !tile ||
      tile.color !== state.turn ||
      kinds[tile.type] !== e.kind ||
      !BASE_IDS.includes(e.sourceBase)
    )
      fail("INVALID_SNAPSHOT", "士兵效果来源无效。");
  }
  const hiddenSourceIds = new Set(
    COLORS.flatMap((c) =>
      [...state.players[c].supply, ...state.players[c].removed].map(
        (t) => t.id,
      ),
    ),
  );
  if (
    [
      ...state.baseQueue,
      ...(state.troopEffect ? [state.troopEffect] : []),
    ].some((e) => hiddenSourceIds.has(e.sourceTileId))
  )
    fail("INVALID_SNAPSHOT", "效果来源不能是从未放置的供应或移出棋子。");
  if (
    (state.phase === "troop" && !troopUsable(state)) ||
    (state.phase === "base" && !returnTargets(state).length) ||
    (state.phase === "turn" &&
      !drawCount(state, state.turn) &&
      !placements(state, state.turn).length)
  )
    fail("INVALID_SNAPSHOT", "快照停留在应自动结算的阶段。");
  for (const region of BOARD.regions) {
    const owner = top(state, region.requiredBases[0])?.color;
    if (
      state.claims[region.id] === null &&
      owner &&
      region.requiredBases.every((id) => top(state, id)?.color === owner)
    )
      fail("INVALID_SNAPSHOT", "完整控制的地区尚未结算奖章。");
  }
  for (const node of BOARD.nodes.filter((n) => n.kind === "headquarters"))
    if (state.board[node.id].length) {
      if (
        state.board[node.id].length !== 1 ||
        state.result?.reason !== "headquarters" ||
        top(state, node.id)?.color !== state.result.winner ||
        node.owner === state.result.winner
      )
        fail("INVALID_SNAPSHOT", "总部占领状态与终局不一致。");
    }
  const result = state.result;
  if (result) {
    if (
      result.reason === "medals" &&
      medalCount(state, result.winner) < BOARD.medalGoal[result.winner]
    )
      fail("INVALID_SNAPSHOT", "胜者奖章未达目标。");
    if (
      result.reason === "headquarters" &&
      !BOARD.nodes.some(
        (n) =>
          n.kind === "headquarters" &&
          n.owner !== result.winner &&
          top(state, n.id)?.color === result.winner,
      )
    )
      fail("INVALID_SNAPSHOT", "终局未占领敌方总部。");
    if (result.reason === "no-actions") {
      const enemy = state.turn === "red" ? "blue" : "red",
        winner =
          medalCount(state, state.turn) > medalCount(state, enemy)
            ? state.turn
            : enemy;
      if (
        drawCount(state, state.turn) ||
        placements(state, state.turn).length ||
        winner !== result.winner
      )
        fail("INVALID_SNAPSHOT", "无动作终局条件不成立。");
    }
  } else if (COLORS.some((c) => medalCount(state, c) >= BOARD.medalGoal[c]))
    fail("INVALID_SNAPSHOT", "奖章已达目标但尚未终局。");
  return state;
}
export function serializeGame(state: GameState): string {
  return JSON.stringify(restoreGame(state));
}
/** Explicit projection: never spread an internal player/state into a response. */
export function playerView(state: GameState, viewer: Color) {
  if (!COLORS.includes(viewer))
    fail("INVALID_VIEWER", "只能获取所属座位视图。");
  return structuredClone({
    schemaVersion: state.schemaVersion,
    rulesetId: state.rulesetId,
    mapId: state.mapId,
    mode: state.mode,
    revision: state.revision,
    turn: state.turn,
    turnNumber: state.turnNumber,
    phase: state.phase,
    board: state.board,
    discard: state.discard,
    claims: state.claims,
    players: Object.fromEntries(
      COLORS.map((c) => [
        c,
        {
          handCount: state.players[c].hand.length,
          supplyCount: state.players[c].supply.length,
          medals: medalCount(state, c),
          ...(c === viewer ? { hand: state.players[c].hand } : {}),
        },
      ]),
    ),
    troopEffect: state.troopEffect
      ? {
          kind: state.troopEffect.kind,
          sourceBase: state.troopEffect.sourceBase,
        }
      : null,
    baseQueue: state.baseQueue.map((e) => ({
      sequence: e.sequence,
      sourceBase: e.sourceBase,
    })),
    result: state.result,
    legal: legalActions(state, viewer),
  });
}

export type GameView = ReturnType<typeof playerView>;
