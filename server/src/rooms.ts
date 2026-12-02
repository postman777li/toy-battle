import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { MAP_ID, type Command, type Reply, type RoomView, type Session } from '../../shared/src/index.js';
import type { RoomStore } from './store.js';
const playerSchema = z.object({ id: z.string().uuid(), nickname: z.string().min(1).max(16), color: z.enum(['red', 'blue']), ready: z.boolean(), online: z.boolean(), tokenHash: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const roomSchema = z.object({ code: z.string(), version: z.number().int().nonnegative(), hostId: z.string().uuid(), createdAt: z.number(), players: z.array(playerSchema).min(1).max(2) }).strict();
type Room = z.infer<typeof roomSchema>;
type Binding = { code: string; playerId: string };
export class RoomError extends Error { constructor(readonly code: string, message: string) { super(message); } }
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const tokenMatches = (token: string, digest: string) => timingSafeEqual(Buffer.from(hash(token), 'hex'), Buffer.from(digest, 'hex'));
export class RoomService {
 private rooms = new Map<string, Room>();
 private bindings = new Map<string, Binding>();
 private tail: Promise<unknown> = Promise.resolve();
 onChange: (code: string) => void = () => {};
 onReplace: (socketId: string) => void = () => {};
 constructor(private store: RoomStore) {}
 async initialize() { await this.store.initialize(); for (const raw of await this.store.load()) { const room = roomSchema.parse(raw); room.players.forEach(p => { p.online = false; }); this.rooms.set(room.code, room); } }
 private serial<T>(work: () => Promise<T>): Promise<T> { const result = this.tail.then(work); this.tail = result.catch(() => {}); return result; }
 private view(room: Room): RoomView { return { code: room.code, version: room.version, hostId: room.hostId, mapId: MAP_ID, phase: 'waiting', players: room.players.map(({ id, nickname, color, ready, online }) => ({ id, nickname, color, ready, online })), allReady: room.players.length === 2 && room.players.every(p => p.ready && p.online), durable: this.store.durable }; }
 publicRoom(code: string) { const room = this.rooms.get(code); return room ? this.view(room) : null; }
 roomCode(socketId: string) { return this.bindings.get(socketId)?.code; }
 private get(code: string): Room { const room = this.rooms.get(code); if (!room) throw new RoomError('ROOM_NOT_FOUND', '房间不存在或已结束，请重新邀请。'); return structuredClone(room); }
 private async commit(room: Room) { await this.store.save(room.code, room); this.rooms.set(room.code, room); }
 private bind(socketId: string, code: string, playerId: string) { for (const [oldId, b] of this.bindings) { if (oldId !== socketId && b.code === code && b.playerId === playerId) { this.bindings.delete(oldId); this.onReplace(oldId); } } this.bindings.set(socketId, { code, playerId }); }
 execute(socketId: string, command: Command): Promise<Reply> { return this.serial(async () => {
  if (command.type === 'create' || command.type === 'join') {
   if (this.bindings.has(socketId)) throw new RoomError('ALREADY_JOINED', '你已在房间中，请先离开。');
   if (command.type === 'create' && this.rooms.size >= 500) throw new RoomError('CAPACITY', '房间较多，请稍后再试。');
   const token = randomBytes(32).toString('base64url'); const id = randomUUID();
   let room: Room;
   if (command.type === 'create') { const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let code = ''; for (let attempt = 0; attempt < 20; attempt++) { code = Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join(''); if (!this.rooms.has(code)) break; code = ''; } if (!code) throw new RoomError('CAPACITY', '暂时无法创建房间，请重试。'); room = { code, version: 0, hostId: id, createdAt: Date.now(), players: [] }; }
   else { room = this.get(command.code); if (room.players.length >= 2) throw new RoomError('ROOM_FULL', '房间已经坐满两位玩家。'); }
   const color = room.players.some(p => p.color === 'red') ? 'blue' : 'red';
   room.players.push({ id, nickname: command.nickname, color, ready: false, online: true, tokenHash: hash(token) }); room.version++;
   await this.commit(room); this.bind(socketId, room.code, id); this.onChange(room.code);
   return { ok: true, room: this.view(room), session: { roomCode: room.code, playerId: id, token } };
  }
  if (command.type === 'resume') {
   if (this.bindings.has(socketId)) throw new RoomError('ALREADY_JOINED', '连接已经绑定房间。');
   const { roomCode, playerId, token } = command.session; const room = this.get(roomCode); const p = room.players.find(p => p.id === playerId);
   if (!p || !tokenMatches(token, p.tokenHash)) throw new RoomError('SESSION_EXPIRED', '房间身份已失效，可能已在其他窗口恢复。');
   const nextToken = randomBytes(32).toString('base64url'); p.tokenHash = hash(nextToken); if (!p.online) { p.online = true; room.version++; }
   await this.commit(room); this.bind(socketId, room.code, p.id); this.onChange(room.code);
   return { ok: true, room: this.view(room), session: { roomCode: room.code, playerId: p.id, token: nextToken } };
  }
  const binding = this.bindings.get(socketId); if (!binding) throw new RoomError('NOT_JOINED', '请先加入房间或恢复连接。');
  const room = this.get(binding.code); if (room.version !== command.expectedVersion) throw new RoomError('STALE_STATE', '房间已更新，请根据最新状态重试。');
  const member = room.players.find(p => p.id === binding.playerId); if (!member) throw new RoomError('NOT_JOINED', '你已离开房间。');
  if (command.type === 'ready') { if (member.ready !== command.ready) { member.ready = command.ready; room.version++; await this.commit(room); this.onChange(room.code); } return { ok: true, room: this.view(room) }; }
  room.players = room.players.filter(p => p.id !== binding.playerId); room.version++;
  if (room.players.length === 0) { await this.store.remove(room.code); this.rooms.delete(room.code); } else { if (room.hostId === binding.playerId) room.hostId = room.players[0].id; await this.commit(room); }
  this.bindings.delete(socketId); this.onChange(room.code); return { ok: true, room: null };
 }); }
 disconnect(socketId: string): Promise<void> { return this.serial(async () => { const b = this.bindings.get(socketId); if (!b) return; this.bindings.delete(socketId); const room = this.get(b.code); const p = room.players.find(p => p.id === b.playerId); if (p) { p.online = false; room.version++; // Presence must be accurate even during a database outage; retry persistence on resume.
   this.rooms.set(room.code, room); this.onChange(room.code); try { await this.store.save(room.code, room); } catch { console.error(JSON.stringify({ event: 'presence_save_failed' })); } }
 }); }
 async idle() { await this.tail; }
}

