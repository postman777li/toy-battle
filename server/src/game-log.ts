import type { Action, GameState } from "../../engine/src";
import { BOARD, top } from "../../engine/src";
import {
  COLOR_NAME,
  NODE_NAME,
  REGION_NAME,
  UNIT_INFO,
} from "../../shared/src/game-copy";
import type { GameLog } from "../../shared/src/game-protocol";
/** Public messages only: never record the identities of drawn or remaining hand/supply tiles. */
export function appendGameLog(
  log: GameLog[],
  before: GameState,
  next: GameState,
  action: Action,
): GameLog[] {
  const actor = before.turn;
  let message = "";
  if (action.type === "place") {
    const tile = before.players[actor].hand.find(
      (t) => t.id === action.tileId,
    )!;
    message = `${COLOR_NAME[actor]}将${UNIT_INFO[tile.type].name}放到${NODE_NAME[action.target]}。`;
  } else if (action.type === "draw")
    message = `${COLOR_NAME[actor]}抽取了 ${next.players[actor].hand.length - before.players[actor].hand.length} 枚士兵。`;
  else if (action.type === "skip")
    message = `${COLOR_NAME[actor]}放弃了本次${before.phase === "base" ? "城堡" : "士兵"}效果。`;
  else if (before.phase === "base") {
    const tile = top(before, action.target!)!;
    message = `${COLOR_NAME[actor]}从${NODE_NAME[action.target!]}拿回${UNIT_INFO[tile.type].name}。`;
  } else if (before.troopEffect?.kind === "remove-enemy") {
    const tile = top(before, action.target!)!;
    message = `${COLOR_NAME[actor]}弃掉${NODE_NAME[action.target!]}的${UNIT_INFO[tile.type].name}。`;
  } else if (before.troopEffect?.kind === "discard-random") {
    const tile = next.discard.at(-1)!;
    message = `${COLOR_NAME[actor]}突袭成功，对方弃置${UNIT_INFO[tile.type].name}。`;
  } else
    message = `${COLOR_NAME[actor]}发动技能，抽取 ${next.players[actor].hand.length - before.players[actor].hand.length} 枚士兵。`;
  const result = [...log, { id: next.revision * 10, actor, message }];
  let index = 1;
  for (const region of BOARD.regions)
    if (!before.claims[region.id] && next.claims[region.id])
      result.push({
        id: next.revision * 10 + index++,
        actor: next.claims[region.id]!,
        message: `${COLOR_NAME[next.claims[region.id]!]}控制${REGION_NAME[region.id]}，获得 ${region.medals} 枚奖章。`,
      });
  return result.slice(-40);
}
