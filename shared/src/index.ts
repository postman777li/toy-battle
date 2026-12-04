import { z } from "zod";
import { actionSchema } from "../../engine/src/model";
import type { MatchSnapshot } from "./game-protocol";
export const MAP_ID = "castle-field-video-v1" as const;
export const ROOM_CODE = /^[A-HJ-NP-Z2-9]{6}$/;
const nickname = z
  .string()
  .trim()
  .min(1, "请输入昵称")
  .max(16, "昵称最多16字")
  .refine((s) => !/[\x00-\x1f\x7f]/.test(s), "昵称含无效字符");
const requestId = z.string().uuid();
const code = z.string().regex(ROOM_CODE);
const session = z
  .object({
    roomCode: code,
    playerId: z.string().uuid(),
    token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  })
  .strict();
export const commandSchema = z.discriminatedUnion("type", [
  z.object({type:z.literal('match-control'),requestId,matchId:z.string().uuid(),expectedRevision:z.number().int().nonnegative(),operation:z.enum(['request-undo','offer-draw','resign','cancel-proposal'])}).strict(),
  z.object({type:z.literal('proposal-answer'),requestId,matchId:z.string().uuid(),expectedRevision:z.number().int().nonnegative(),proposalId:z.string().uuid(),accept:z.boolean()}).strict(),
  z
    .object({
      type: z.literal("create"),
      requestId,
      nickname,
      mode: z.enum(["normal", "beginner"]).default("normal"),
    })
    .strict(),
  z.object({ type: z.literal("join"), requestId, nickname, code }).strict(),
  z.object({ type: z.literal("resume"), requestId, session }).strict(),
  z
    .object({
      type: z.literal("ready"),
      requestId,
      ready: z.boolean(),
      expectedVersion: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal("leave"),
      requestId,
      expectedVersion: z.number().int().nonnegative().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("start"),
      requestId,
      expectedVersion: z.number().int().nonnegative(),
    })
    .strict(),
  z
    .object({
      type: z.literal("rematch"),
      requestId,
      expectedVersion: z.number().int().nonnegative(),
    })
    .strict(),
  z.object({ type: z.literal("sync"), requestId }).strict(),
  z
    .object({
      type: z.literal("game-action"),
      requestId,
      matchId: z.string().uuid(),
      expectedRevision: z.number().int().nonnegative(),
      action: actionSchema,
    })
    .strict(),
]);
export type Command = z.input<typeof commandSchema>;
export type Session = z.infer<typeof session>;
export interface PlayerView {
  id: string;
  nickname: string;
  color: "red" | "blue";
  ready: boolean;
  online: boolean;
}
export interface RoomView {
  score: {red:number;blue:number;draws:number;games:number};
  code: string;
  version: number;
  hostId: string;
  mapId: typeof MAP_ID;
  mode: "normal" | "beginner";
  matchId: string | null;
  phase: "waiting" | "playing" | "finished";
  players: PlayerView[];
  allReady: boolean;
  durable: boolean;
}
export type Reply =
  | {
      ok: true;
      room: RoomView | null;
      session?: Session;
      game?: MatchSnapshot | null;
    }
  | { ok: false; code: string; message: string };
export const sessionSchema = session;
