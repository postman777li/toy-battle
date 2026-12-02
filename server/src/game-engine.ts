import { randomInt } from "node:crypto";
import {
  applyAction,
  createGame,
  playerView,
  restoreGame,
  type Color,
  type GameState,
} from "../../engine/src/index";

/** Room integration must derive actor from an authenticated seat, never from a client color. */
export const createAuthoritativeGame = (
  mode: "normal" | "beginner" = "normal",
) => createGame(randomInt, { mode });
export const applyAuthoritativeAction = (
  state: GameState,
  actor: Color,
  payload: unknown,
) => applyAction(state, actor, payload, randomInt);
export const viewForSeat = (state: GameState, actor: Color) =>
  playerView(state, actor);
export const loadAuthoritativeGame = restoreGame;
