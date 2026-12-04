import {
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual,
} from "node:crypto";
import { z } from "zod";
import {
  MAP_ID,
  type Command,
  type Reply,
  type RoomView,
  type Session,
} from "../../shared/src/index.js";
import {
  RuleError,
  stateSchema,
  restoreGame,
  playerView,
  type GameState,
} from "../../engine/src";
import type { MatchSnapshot } from "../../shared/src/game-protocol";
import {
  createAuthoritativeGame,
  applyAuthoritativeAction,
} from "./game-engine";
import { appendGameLog } from "./game-log";
import type { RoomStore } from "./store.js";
const playerSchema = z
  .object({
    id: z.string().uuid(),
    nickname: z.string().min(1).max(16),
    color: z.enum(["red", "blue"]),
    ready: z.boolean(),
    online: z.boolean(),
    tokenHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
const logSchema = z
  .object({
    id: z.number().int().nonnegative(),
    actor: z.enum(["red", "blue"]),
    message: z.string().max(500),
  })
  .strict();
const receiptSchema = z
  .object({
    playerId: z.string().uuid(),
    requestId: z.string().uuid(),
    fingerprint: z.string().max(2048),
  })
  .strict();
const roomSchema = z
  .object({
    schemaVersion: z.literal(2).default(2),
    code: z.string(),
    version: z.number().int().nonnegative(),
    hostId: z.string().uuid(),
    createdAt: z.number(),
    lastActiveAt: z.number().optional(),
    score:z.object({red:z.number().nonnegative(),blue:z.number().nonnegative(),draws:z.number().int().nonnegative(),games:z.number().int().nonnegative()}).strict().default({red:0,blue:0,draws:0,games:0}),
    players: z.array(playerSchema).min(1).max(2),
    mode: z.enum(["normal", "beginner"]).default("normal"),
    match: z
      .object({
        id: z.string().uuid(),
        state: stateSchema,
        log: z.array(logSchema).max(40),
        undo:z.object({actor:z.enum(['red','blue']),state:stateSchema,log:z.array(logSchema).max(40)}).strict().nullable().default(null),
        proposal:z.object({id:z.string().uuid(),kind:z.enum(['undo','draw']),from:z.enum(['red','blue'])}).strict().nullable().default(null),
      })
      .strict()
      .nullable()
      .default(null),
    receipts: z.array(receiptSchema).max(128).default([]),
  })
  .strict();
type Room = z.infer<typeof roomSchema>;
type Binding = { code: string; playerId: string };
export class RoomError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
export interface RoomServiceOptions {
  createGame?: (mode: "normal" | "beginner") => GameState;
  now?: () => number;
  idleTtlMs?: number;
}
const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");
const tokenMatches = (token: string, digest: string) =>
  timingSafeEqual(Buffer.from(hash(token), "hex"), Buffer.from(digest, "hex"));
export class RoomService {
  private rooms = new Map<string, Room>();
  private bindings = new Map<string, Binding>();
  private tail: Promise<unknown> = Promise.resolve();
  onChange: (code: string) => void = () => {};
  onReplace: (socketId: string) => void = () => {};
  constructor(
    private store: RoomStore,
    private options: RoomServiceOptions = {},
  ) {}
  private now() { return (this.options.now ?? Date.now)(); }
  private expired(room: Room) {
    return room.players.every(p => !p.online) &&
      this.now() - (room.lastActiveAt ?? room.createdAt) >= (this.options.idleTtlMs ?? 5 * 60000);
  }
  async initialize() {
    await this.store.initialize();
    for (const raw of await this.store.load()) {
      const room = roomSchema.parse(raw);
      if (
        new Set(room.players.map((p) => p.id)).size !== room.players.length ||
        new Set(room.players.map((p) => p.color)).size !==
          room.players.length ||
        !room.players.some((p) => p.id === room.hostId)
      )
        throw new Error("Invalid saved room roster");
      if (room.match) {
        room.match.state = restoreGame(room.match.state);
        if (room.match.undo) room.match.undo.state=restoreGame(room.match.undo.state);
        if (room.players.length !== 2 || room.mode !== room.match.state.mode)
          throw new Error("Invalid saved match roster");
      }
      if (room.players.some((p) => p.online)) room.version++;
      room.players.forEach((p) => (p.online = false));
      if (this.expired(room)) { await this.store.remove(room.code); continue; }
      this.rooms.set(room.code, room);
    }
  }
  private serial<T>(work: () => Promise<T>): Promise<T> {
    const result = this.tail.then(work);
    this.tail = result.catch(() => {});
    return result;
  }
  private view(room: Room): RoomView {
    return {
      score:structuredClone(room.score),
      code: room.code,
      version: room.version,
      hostId: room.hostId,
      mapId: MAP_ID,
      mode: room.mode,
      matchId: room.match?.id ?? null,
      phase: room.match
        ? room.match.state.result
          ? "finished"
          : "playing"
        : "waiting",
      players: room.players.map(({ id, nickname, color, ready, online }) => ({
        id,
        nickname,
        color,
        ready,
        online,
      })),
      allReady:
        room.players.length === 2 &&
        room.players.every((p) => p.ready && p.online),
      durable: this.store.durable,
    };
  }
  publicRoom(code: string) {
    const room = this.rooms.get(code);
    return room ? this.view(room) : null;
  }
  roomCode(socketId: string) {
    return this.bindings.get(socketId)?.code;
  }
  gameForSocket(socketId: string): MatchSnapshot | null {
    const b = this.bindings.get(socketId),
      r = b ? this.rooms.get(b.code) : null,
      p = r?.players.find((p) => p.id === b?.playerId);
    if (!r?.match || !p) return null;
    return {
      score:structuredClone(r.score),
      proposal:structuredClone(r.match.proposal),
      canUndo:!r.match.state.result && r.match.undo?.actor===p.color,
      roomCode: r.code,
      roomVersion: r.version,
      matchId: r.match.id,
      viewer: p.color,
      view: playerView(r.match.state, p.color),
      log: structuredClone(r.match.log),
      players: this.view(r).players,
      paused: !r.match.state.result && !r.players.every((p) => p.online),
      durable: this.store.durable,
    };
  }
  replyFor(socketId: string): Reply {
    const code = this.roomCode(socketId);
    return {
      ok: true,
      room: code ? this.publicRoom(code) : null,
      game: this.gameForSocket(socketId),
    };
  }
  private get(code: string): Room {
    const room = this.rooms.get(code);
    if (!room)
      throw new RoomError("ROOM_NOT_FOUND", "房间不存在或已结束，请重新邀请。");
    return structuredClone(room);
  }
  private async commit(room: Room) {
    room.lastActiveAt = this.now();
    await this.store.save(room.code, room);
    this.rooms.set(room.code, room);
  }
  private bind(socketId: string, code: string, playerId: string) {
    for (const [oldId, b] of this.bindings)
      if (oldId !== socketId && b.code === code && b.playerId === playerId) {
        this.bindings.delete(oldId);
        this.onReplace(oldId);
      }
    this.bindings.set(socketId, { code, playerId });
  }
  private start(room: Room) {
    const state = (this.options.createGame ?? createAuthoritativeGame)(
      room.mode,
    );
    room.match = {
      id: randomUUID(),
      state: restoreGame(state),
      log: [
        { id: 0, actor: state.turn, message: "双方已就位，新的城堡对局开始。" },
      ],
      undo:null,
      proposal:null,
    };
    room.players.forEach((p) => (p.ready = false));
  }
  private recordScore(room:Room) {
    const result=room.match!.state.result!;
    room.score.games++;
    if (result.winner) room.score[result.winner]++;
    else { room.score.red+=0.5;room.score.blue+=0.5;room.score.draws++; }
  }
  private conclude(room:Room,winner:'red'|'blue'|null,reason:'resignation'|'agreed-draw') {
    const match=room.match!;
    match.state=restoreGame({...match.state,revision:match.state.revision+1,phase:'finished',troopEffect:null,baseQueue:[],result:winner?{winner,loser:winner==='red'?'blue':'red',reason:'resignation'}:{winner:null,loser:null,reason:'agreed-draw'}});
    match.proposal=null;match.undo=null;
    match.log.push({id:match.state.revision,actor:winner??match.state.turn,message:reason==='agreed-draw'?'双方同意和棋，本局各得0.5分。':'一方认输，本局结束，胜方得1分。'});
    match.log=match.log.slice(-40);
    room.players.forEach(p=>p.ready=false);
    this.recordScore(room);
  }
  execute(socketId: string, command: Command): Promise<Reply> {
    return this.serial(async () => {
      if (command.type === "create" || command.type === "join") {
        if (this.bindings.has(socketId))
          throw new RoomError("ALREADY_JOINED", "你已在房间中，请先离开。");
        if (command.type === "create" && this.rooms.size >= 500)
          throw new RoomError("CAPACITY", "房间较多，请稍后再试。");
        const token = randomBytes(32).toString("base64url"),
          id = randomUUID();
        let room: Room;
        if (command.type === "create") {
          const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
          let code = "";
          for (let attempt = 0; attempt < 20; attempt++) {
            code = Array.from(
              { length: 6 },
              () => alphabet[randomInt(alphabet.length)],
            ).join("");
            if (!this.rooms.has(code)) break;
            code = "";
          }
          if (!code)
            throw new RoomError("CAPACITY", "暂时无法创建房间，请重试。");
          room = {
            schemaVersion: 2,
            code,
            version: 0,
            hostId: id,
            createdAt: this.now(),
            players: [],
            mode: command.mode ?? "normal",
            match: null,
            receipts: [],
            score:{red:0,blue:0,draws:0,games:0},
          };
        } else {
          room = this.get(command.code);
          if (this.expired(room)) { await this.store.remove(room.code);this.rooms.delete(room.code);this.onChange(room.code);throw new RoomError('ROOM_NOT_FOUND','房间已过期，请重新创建。'); }
          if (room.players.length >= 2 || room.match)
            throw new RoomError("ROOM_FULL", "房间已经坐满两位玩家。");
        }
        const color = room.players.some((p) => p.color === "red")
          ? "blue"
          : "red";
        room.players.push({
          id,
          nickname: command.nickname,
          color,
          ready: false,
          online: true,
          tokenHash: hash(token),
        });
        room.version++;
        await this.commit(room);
        this.bind(socketId, room.code, id);
        this.onChange(room.code);
        return {
          ...this.replyFor(socketId),
          session: { roomCode: room.code, playerId: id, token },
        } as Reply;
      }
      if (command.type === "resume") {
        if (this.bindings.has(socketId))
          throw new RoomError("ALREADY_JOINED", "连接已经绑定房间。");
        const { roomCode, playerId, token } = command.session,
          room = this.get(roomCode),
          p = room.players.find((p) => p.id === playerId);
        if (this.expired(room)) {
          await this.store.remove(room.code);
          this.rooms.delete(room.code);
          this.onChange(room.code);
          throw new RoomError("ROOM_NOT_FOUND", "房间长时间无人在线，已过期，请重新邀请。");
        }
        if (!p || !tokenMatches(token, p.tokenHash))
          throw new RoomError(
            "SESSION_EXPIRED",
            "房间身份已失效，可能已在其他窗口恢复。",
          );
        const nextToken = randomBytes(32).toString("base64url");
        p.tokenHash = hash(nextToken);
        if (!p.online) {
          p.online = true;
          room.version++;
        }
        await this.commit(room);
        this.bind(socketId, room.code, p.id);
        this.onChange(room.code);
        return {
          ...this.replyFor(socketId),
          session: { roomCode: room.code, playerId: p.id, token: nextToken },
        } as Reply;
      }
      const b = this.bindings.get(socketId);
      if (!b) throw new RoomError("NOT_JOINED", "请先加入房间或恢复连接。");
      const room = this.get(b.code),
        member = room.players.find((p) => p.id === b.playerId);
      if (!member) throw new RoomError("NOT_JOINED", "你已离开房间。");
      if (command.type === "sync") return this.replyFor(socketId);
      const fingerprint = JSON.stringify(command),
        previous = room.receipts.find(
          (r) => r.playerId === member.id && r.requestId === command.requestId,
        );
      if (previous) {
        if (previous.fingerprint !== fingerprint)
          throw new RoomError("REQUEST_ID_REUSED", "请求编号冲突，请重试。");
        return this.replyFor(socketId);
      }
      if (command.type === "match-control" || command.type === "proposal-answer") {
        if (!room.match || room.match.id!==command.matchId) throw new RoomError('STALE_MATCH','对局已更换，请同步棋局。');
        const match=room.match;
        if (match.state.result) throw new RoomError('MATCH_FINISHED','本局已结束。');
        if (match.state.revision!==command.expectedRevision) throw new RoomError('STALE_STATE','棋局已更新，请同步后重试。');
        if (command.type==='match-control') {
          if (command.operation==='resign') {
            this.conclude(room,member.color==='red'?'blue':'red','resignation');
          } else if (command.operation==='cancel-proposal') {
            if (!match.proposal || match.proposal.from!==member.color) throw new RoomError('NO_PROPOSAL','没有你发起的申请。');
            match.proposal=null;
          } else {
            if (!room.players.every(p=>p.online)) throw new RoomError('PEER_OFFLINE','请等待对方上线。');
            if (match.proposal) throw new RoomError('PROPOSAL_PENDING','请先处理当前申请。');
            if (command.operation==='request-undo' && match.undo?.actor!==member.color) throw new RoomError('UNDO_UNAVAILABLE','只能撤回自己最近一回合，且对方尚未行动。');
            match.proposal={id:randomUUID(),kind:command.operation==='request-undo'?'undo':'draw',from:member.color};
          }
        } else {
          const proposal=match.proposal;
          if (!proposal || proposal.id!==command.proposalId) throw new RoomError('NO_PROPOSAL','申请已失效。');
          if (proposal.from===member.color) throw new RoomError('PEER_ONLY','需要对方同意，不能自己批准。');
          if (!room.players.every(p=>p.online)) throw new RoomError('PEER_OFFLINE','请等待双方上线。');
          if (command.accept) {
            if (proposal.kind==='draw') this.conclude(room,null,'agreed-draw');
            else {
              if (!match.undo || match.undo.actor!==proposal.from) throw new RoomError('UNDO_UNAVAILABLE','该回合已无法撤回。');
              const revision=match.state.revision+1;
              match.state=restoreGame({...structuredClone(match.undo.state),revision});
              match.log=structuredClone(match.undo.log);
              match.log.push({id:revision,actor:proposal.from,message:'双方同意悔棋，已撤回最近一整回合（含技能）。'});
              match.log=match.log.slice(-40);
              match.undo=null;
            }
          }
          match.proposal=null;
        }
        room.version++;
      } else if (command.type === "game-action") {
        if (!room.match || room.match.id !== command.matchId)
          throw new RoomError("STALE_MATCH", "对局已经更换，请同步当前棋局。");
        if (!room.players.every((p) => p.online))
          throw new RoomError(
            "PEER_OFFLINE",
            "有玩家离线，棋局暂停，等待重连后继续。",
          );
        if (room.match.state.revision !== command.expectedRevision)
          throw new RoomError(
            "STALE_STATE",
            "棋局已更新，请根据最新状态重试。",
          );
        const before = room.match.state;
        if (room.match.proposal) throw new RoomError('PROPOSAL_PENDING','请先同意、拒绝或取消申请。');
        let next: GameState;
        try {
          next = applyAuthoritativeAction(before, member.color, command.action);
        } catch (e) {
          if (e instanceof RuleError) throw new RoomError(e.code, e.message);
          throw e;
        }
        if (!room.match.undo || room.match.undo.actor!==member.color || room.match.undo.state.turnNumber!==before.turnNumber)
          room.match.undo={actor:member.color,state:structuredClone(before),log:structuredClone(room.match.log)};
        room.match.log = appendGameLog(
          room.match.log,
          before,
          next,
          command.action,
        );
        room.match.state = next;
        if (next.result) { room.players.forEach((p) => (p.ready = false)); this.recordScore(room); room.match.undo=null; }
        room.version++;
      } else {
        if (command.type !== 'leave' && room.version !== command.expectedVersion)
          throw new RoomError(
            "STALE_STATE",
            "房间已更新，请根据最新状态重试。",
          );
        if (command.type === "leave") {
          if (room.match) {
            await this.store.remove(room.code);
            this.rooms.delete(room.code);
            for (const [id, binding] of this.bindings)
              if (binding.code === room.code) this.bindings.delete(id);
            this.onChange(room.code);
            return { ok: true, room: null, game: null };
          }
          room.players = room.players.filter((p) => p.id !== member.id);
          room.version++;
          room.match = null;
          room.players.forEach((p) => (p.ready = false));
          room.receipts = [];
          if (!room.players.length) {
            await this.store.remove(room.code);
            this.rooms.delete(room.code);
          } else {
            if (room.hostId === member.id) room.hostId = room.players[0].id;
            await this.commit(room);
          }
          this.bindings.delete(socketId);
          this.onChange(room.code);
          return { ok: true, room: null, game: null };
        }
        if (command.type === "ready") {
          if (room.match)
            throw new RoomError(
              "MATCH_STARTED",
              "已进入对局，请使用对局操作。",
            );
          if (member.ready !== command.ready) {
            member.ready = command.ready;
            room.version++;
          }
        } else if (command.type === "start") {
          if (room.match)
            throw new RoomError("MATCH_STARTED", "对局已经开始。");
          if (member.id !== room.hostId)
            throw new RoomError("HOST_ONLY", "只有房主可以开始对局。");
          if (
            room.players.length !== 2 ||
            !room.players.every((p) => p.online && p.ready)
          )
            throw new RoomError("NOT_READY", "请等待双方在线并准备。");
          this.start(room);
          room.version++;
        } else if (command.type === "rematch") {
          if (!room.match?.state.result)
            throw new RoomError(
              "MATCH_NOT_FINISHED",
              "请在对局结束后申请再来一局。",
            );
          if (!room.players.every((p) => p.online))
            throw new RoomError("PEER_OFFLINE", "请等待对方重连后再来一局。");
          if (!member.ready) {
            member.ready = true;
            room.version++;
          }
          if (room.players.every((p) => p.ready)) this.start(room);
        }
      }
      room.receipts.push({
        playerId: member.id,
        requestId: command.requestId,
        fingerprint,
      });
      room.receipts = room.receipts.slice(-128);
      await this.commit(room);
      this.onChange(room.code);
      return this.replyFor(socketId);
    });
  }
  disconnect(socketId: string): Promise<void> {
    return this.serial(async () => {
      const b = this.bindings.get(socketId);
      if (!b) return;
      this.bindings.delete(socketId);
      const room = this.get(b.code),
        p = room.players.find((p) => p.id === b.playerId);
      if (p) {
        p.online = false;
        room.lastActiveAt = this.now();
        room.version++;
        this.rooms.set(room.code, room);
        this.onChange(room.code);
        try {
          await this.store.save(room.code, room);
        } catch {
          console.error(JSON.stringify({ event: "presence_save_failed" }));
        }
      }
    });
  }
  async idle() {
    await this.tail;
  }
  pruneExpired(): Promise<void> {
    return this.serial(async () => {
      for (const [code, room] of this.rooms) if (this.expired(room)) {
        await this.store.remove(code);
        this.rooms.delete(code);
        this.onChange(code);
      }
    });
  }
}
