import { z } from 'zod';
export const MAP_ID = 'castle-field-video-v1' as const;
export const ROOM_CODE = /^[A-HJ-NP-Z2-9]{6}$/;
const nickname = z.string().trim().min(1, '请输入昵称').max(16, '昵称最多16字').refine(s => !/[\x00-\x1f\x7f]/.test(s), '昵称含无效字符');
const requestId = z.string().uuid();
const code = z.string().regex(ROOM_CODE);
const session = z.object({ roomCode: code, playerId: z.string().uuid(), token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
export const commandSchema = z.discriminatedUnion('type', [
 z.object({ type: z.literal('create'), requestId, nickname }).strict(),
 z.object({ type: z.literal('join'), requestId, nickname, code }).strict(),
 z.object({ type: z.literal('resume'), requestId, session }).strict(),
 z.object({ type: z.literal('ready'), requestId, ready: z.boolean(), expectedVersion: z.number().int().nonnegative() }).strict(),
 z.object({ type: z.literal('leave'), requestId, expectedVersion: z.number().int().nonnegative() }).strict(),
]);
export type Command = z.infer<typeof commandSchema>;
export type Session = z.infer<typeof session>;
export interface PlayerView { id: string; nickname: string; color: 'red' | 'blue'; ready: boolean; online: boolean; }
export interface RoomView { code: string; version: number; hostId: string; mapId: typeof MAP_ID; phase: 'waiting'; players: PlayerView[]; allReady: boolean; durable: boolean; }
export type Reply = { ok: true; room: RoomView | null; session?: Session } | { ok: false; code: string; message: string };
export const sessionSchema = session;
