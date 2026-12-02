import type { Color, GameView } from "../../engine/src";
export type DemoScenario = "battle" | "opening" | "endgame";
export interface DemoLog {
  id: number;
  actor: Color;
  message: string;
}
export interface DemoSnapshot {
  viewer: Color;
  view: GameView;
  log: DemoLog[];
}
export interface DemoCreated extends DemoSnapshot {
  token: string;
}
