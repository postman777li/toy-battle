import type { Action, Color, GameView } from "../../engine/src";
import type { PlayerView } from "./index";
export interface GameLog {
  id: number;
  actor: Color;
  message: string;
}
export interface TableSnapshot {
  viewer: Color;
  view: GameView;
  log: GameLog[];
}
export interface MatchSnapshot extends TableSnapshot {
  roomCode: string;
  roomVersion: number;
  matchId: string;
  paused: boolean;
  players: PlayerView[];
  durable: boolean;
}
export interface RemoteTable {
  snapshot: MatchSnapshot;
  connected: boolean;
  busy: boolean;
  action: (action: Action, revision: number) => Promise<TableSnapshot>;
  refresh: () => Promise<TableSnapshot>;
  rematch: () => Promise<void>;
  leave: () => Promise<void>;
}
