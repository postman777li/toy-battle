import {
  BASE_IDS,
  BOARD,
  COLORS,
  RULES,
  fail,
  neighbors,
  other,
  type Color,
  type GameState,
  type Tile,
  type TroopEffect,
} from "./model";

export function top(state: GameState, id: string): Tile | undefined {
  return state.board[id]?.at(-1);
}
export function medalCount(state: GameState, color: Color): number {
  return BOARD.regions.reduce(
    (sum, r) => sum + (state.claims[r.id] === color ? r.medals : 0),
    0,
  );
}
export function drawCount(
  state: GameState,
  color: Color,
  amount = RULES.normalDrawCount,
): number {
  return Math.max(
    0,
    Math.min(
      amount,
      state.players[color].supply.length,
      RULES.rackLimit - state.players[color].hand.length,
    ),
  );
}
/** Only friendly top troops allow traversing an intermediate base. */
export function connectedTargets(state: GameState, color: Color): Set<string> {
  const headquarters = BOARD.nodes.find(
    (n) => n.kind === "headquarters" && n.owner === color,
  )!.id;
  const reached = new Set<string>(),
    walked = new Set([headquarters]),
    queue = [headquarters];
  while (queue.length) {
    const at = queue.shift()!;
    for (const next of neighbors(at)) {
      reached.add(next);
      if (
        !walked.has(next) &&
        BASE_IDS.includes(next) &&
        top(state, next)?.color === color
      ) {
        walked.add(next);
        queue.push(next);
      }
    }
  }
  reached.delete(headquarters);
  return reached;
}
export function placementError(
  state: GameState,
  color: Color,
  tile: Tile,
  target: string,
): string | null {
  const node = BOARD.nodes.find((n) => n.id === target);
  if (!node) return "UNKNOWN_BASE";
  if (tile.color !== color) return "NOT_YOUR_TILE";
  if (node.kind === "headquarters" && node.owner === color)
    return "OWN_HEADQUARTERS";
  if (
    !(tile.type === 4 && node.kind !== "headquarters") &&
    !connectedTargets(state, color).has(target)
  )
    return "NOT_CONNECTED";
  const enemy = top(state, target);
  if (
    enemy &&
    enemy.color !== color &&
    tile.type !== "wild" &&
    enemy.type !== "wild" &&
    tile.type <= enemy.type
  )
    return "INSUFFICIENT_POWER";
  return null;
}
export function placements(
  state: GameState,
  color: Color,
): Array<{ tileId: string; targets: string[] }> {
  return state.players[color].hand.flatMap((tile) => {
    const targets = BOARD.nodes
      .filter((n) => !placementError(state, color, tile, n.id))
      .map((n) => n.id);
    return targets.length ? [{ tileId: tile.id, targets }] : [];
  });
}
export function returnTargets(state: GameState): string[] {
  const event = state.baseQueue[0];
  if (!event || state.players[state.turn].hand.length >= RULES.rackLimit)
    return [];
  return BASE_IDS.filter((id) => {
    const tile = top(state, id);
    return tile?.color === state.turn && tile.id !== event.sourceTileId;
  });
}
export function removeTargets(state: GameState, effect: TroopEffect): string[] {
  return neighbors(effect.sourceBase).filter(
    (id) =>
      BASE_IDS.includes(id) && top(state, id)?.color === other(state.turn),
  );
}
export function troopUsable(state: GameState): boolean {
  const effect = state.troopEffect;
  if (!effect) return false;
  switch (effect.kind) {
    case "draw-two":
      return drawCount(state, state.turn, 2) > 0;
    case "draw-one":
      return drawCount(state, state.turn, 1) > 0;
    case "captain":
      return placements(state, state.turn).length > 0;
    case "remove-enemy":
      return removeTargets(state, effect).length > 0;
    case "discard-random":
      return state.players[other(state.turn)].hand.length > 0;
  }
}
export function finish(
  state: GameState,
  winner: Color,
  reason: Exclude<NonNullable<GameState["result"]>["reason"], "agreed-draw">,
) {
  state.result = { winner, loser: other(winner), reason };
  state.phase = "finished";
  state.troopEffect = null;
  state.baseQueue = [];
}
/** Award every newly completed region after a single atomic board change. */
export function checkpoint(state: GameState) {
  for (const region of BOARD.regions) {
    if (state.claims[region.id] !== null) continue;
    const color = top(state, region.requiredBases[0])?.color;
    if (
      color &&
      region.requiredBases.every((id) => top(state, id)?.color === color)
    )
      state.claims[region.id] = color;
  }
  for (const color of COLORS)
    if (medalCount(state, color) >= BOARD.medalGoal[color]) {
      finish(state, color, "medals");
      return;
    }
}
export function checkNoActions(state: GameState) {
  if (
    state.phase !== "turn" ||
    drawCount(state, state.turn) > 0 ||
    placements(state, state.turn).length > 0
  )
    return;
  const opponent = other(state.turn);
  finish(
    state,
    medalCount(state, state.turn) > medalCount(state, opponent)
      ? state.turn
      : opponent,
    "no-actions",
  );
}
/** Exhausting a captain effect never invokes the normal-turn no-actions rule. */
export function settle(state: GameState) {
  if (state.phase === "finished") return;
  if (troopUsable(state)) {
    state.phase = "troop";
    return;
  }
  state.troopEffect = null;
  while (state.baseQueue.length) {
    if (returnTargets(state).length) {
      state.phase = "base";
      return;
    }
    state.baseQueue.shift();
  }
  state.turn = other(state.turn);
  state.turnNumber++;
  state.phase = "turn";
  checkNoActions(state);
}
export interface LegalActions {
  draw: boolean;
  placements: Array<{ tileId: string; targets: string[] }>;
  effect: null | {
    kind: TroopEffect["kind"] | "return-own";
    sourceTileId: string;
    sourceBase: string;
    targets: string[];
    canResolve: boolean;
    canSkip: true;
  };
}
export function legalActions(state: GameState, color: Color): LegalActions {
  const none: LegalActions = { draw: false, placements: [], effect: null };
  if (state.phase === "finished" || color !== state.turn) return none;
  if (state.phase === "turn")
    return {
      draw: drawCount(state, color) > 0,
      placements: placements(state, color),
      effect: null,
    };
  if (state.phase === "base") {
    const source = state.baseQueue[0];
    return {
      ...none,
      effect: {
        kind: "return-own",
        sourceTileId: source.sourceTileId,
        sourceBase: source.sourceBase,
        targets: returnTargets(state),
        canResolve: true,
        canSkip: true,
      },
    };
  }
  const effect = state.troopEffect!;
  return {
    draw: false,
    placements: effect.kind === "captain" ? placements(state, color) : [],
    effect: {
      ...effect,
      targets:
        effect.kind === "remove-enemy" ? removeTargets(state, effect) : [],
      canResolve: effect.kind !== "captain",
      canSkip: true,
    },
  };
}
export function assertPlacement(
  state: GameState,
  color: Color,
  tile: Tile,
  target: string,
) {
  const error = placementError(state, color, tile, target);
  if (error)
    fail(
      error,
      (
        {
          UNKNOWN_BASE: "目标不存在。",
          NOT_YOUR_TILE: "只能放自己的士兵。",
          OWN_HEADQUARTERS: "不能放到己方总部。",
          NOT_CONNECTED: "目标未与己方总部连接。",
          INSUFFICIENT_POWER: "不能覆盖同等或更强的敌兵。",
        } as Record<string, string>
      )[error],
    );
}
