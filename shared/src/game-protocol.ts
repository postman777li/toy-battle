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
  score: {red:number;blue:number;draws:number;games:number};
  proposal: {id:string;kind:'undo'|'draw';from:'red'|'blue'} | null;
  canUndo: boolean;
  roomCode: string;
  roomVersion: number;
  matchId: string;
  paused: boolean;
  players: PlayerView[];
  durable: boolean;
}
export interface RemoteTable {
  control: (operation:'request-undo'|'offer-draw'|'resign'|'cancel-proposal') => Promise<void>;
  answer: (accept:boolean) => Promise<void>;
  snapshot: MatchSnapshot;
  connected: boolean;
  busy: boolean;
  action: (action: Action, revision: number) => Promise<TableSnapshot>;
  refresh: () => Promise<TableSnapshot>;
  rematch: () => Promise<void>;
  leave: () => Promise<void>;
}
