import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {RoomService} from '../server/src/rooms';
import {MemoryRoomStore} from '../server/src/store';
import {demoPosition} from '../server/src/table-demo';
import type {Command,Reply} from '../shared/src';
import {commandSchema} from '../shared/src';
const ok=(r:Reply)=>{if(!r.ok)throw Error(r.code+': '+r.message);return r;};
async function setup(scenario:'battle'|'endgame'='battle',store=new MemoryRoomStore()) {
 const r=new RoomService(store,{createGame:mode=>demoPosition(scenario,mode)});await r.initialize();
 const run=(id:string,c:Record<string,unknown>)=>r.execute(id,{requestId:randomUUID(),...c} as Command);
 const red=ok(await run('R',{type:'create',nickname:'红'})),blue=ok(await run('B',{type:'join',nickname:'蓝',code:red.room!.code}));
 let v=ok(await run('R',{type:'ready',ready:true,expectedVersion:blue.room!.version}));v=ok(await run('B',{type:'ready',ready:true,expectedVersion:v.room!.version}));v=ok(await run('R',{type:'start',expectedVersion:v.room!.version}));
 const control=(id:string,operation:string)=>{const g=r.gameForSocket(id)!;return run(id,{type:'match-control',operation,matchId:g.matchId,expectedRevision:g.view.revision});};
 const answer=(id:string,accept:boolean)=>{const g=r.gameForSocket(id)!;return run(id,{type:'proposal-answer',accept,matchId:g.matchId,expectedRevision:g.view.revision,proposalId:g.proposal!.id});};
 const move=(id:string,action:unknown)=>{const g=r.gameForSocket(id)!;return run(id,{type:'game-action',matchId:g.matchId,expectedRevision:g.view.revision,action});};
 const captain=()=>{const g=r.gameForSocket('R')!;return move('R',{type:'place',tileId:g.view.players.red.hand!.find(t=>t.type===2)!.id,target:'S1'});};
 return{r,run,red,blue,control,answer,move,captain,store,initial:v.game!};
}
describe('朋友房间操作',()=>{
 it('对手离线且房间版本已变化，也能离开并在原连接开新房间',async()=>{
  const a=await setup();await a.r.disconnect('B');const left=ok(await a.run('R',{type:'leave',expectedVersion:0}));expect(left.room).toBeNull();expect(a.r.publicRoom(a.red.room!.code)).toBeNull();expect(ok(await a.run('R',{type:'create',nickname:'新房'})).room!.code).not.toBe(a.red.room!.code);
 });
 it('认输无需对方在线或同意，只计一次并保留比分到下一局',async()=>{
  const a=await setup();await a.r.disconnect('B');const g=a.r.gameForSocket('R')!,request={type:'match-control',operation:'resign',matchId:g.matchId,expectedRevision:g.view.revision,requestId:randomUUID()};
  const result=ok(await a.run('R',request));expect(result.game!.view.result).toEqual({winner:'blue',loser:'red',reason:'resignation'});expect(result.game!.score).toEqual({red:0,blue:1,games:1,draws:0});expect(ok(await a.run('R',request)).game!.score.blue).toBe(1);
  ok(await a.run('B2',{type:'resume',session:a.blue.session}));let v=ok(await a.run('R',{type:'rematch',expectedVersion:a.r.publicRoom(g.roomCode)!.version}));v=ok(await a.run('B2',{type:'rematch',expectedVersion:v.room!.version}));expect(v.game!.view.result).toBeNull();expect(v.game!.score.blue).toBe(1);expect(v.game!.matchId).not.toBe(g.matchId);
 });
 it('和棋必须对方批准，拒绝不结束，批准双方各半分',async()=>{
  const a=await setup();ok(await a.control('R','offer-draw'));expect(a.r.gameForSocket('R')!.view.result).toBeNull();await expect(a.answer('R',true)).rejects.toMatchObject({code:'PEER_ONLY'});ok(await a.answer('B',false));expect(a.r.gameForSocket('R')!.score.games).toBe(0);ok(await a.control('B','offer-draw'));const g=ok(await a.answer('R',true)).game!;expect(g.view.result).toEqual({winner:null,loser:null,reason:'agreed-draw'});expect(g.score).toEqual({red:.5,blue:.5,draws:1,games:1});expect(g.view.phase).toBe('finished');expect(g.view.legal.placements).toEqual([]);
 });
 it('申请期间暂停落子，可取消；过期申请无法再批准',async()=>{
  const a=await setup();const g=ok(await a.control('R','offer-draw')).game!;await expect(a.move('R',{type:'draw'})).rejects.toMatchObject({code:'PROPOSAL_PENDING'});ok(await a.control('R','cancel-proposal'));await expect(a.run('B',{type:'proposal-answer',matchId:g.matchId,expectedRevision:g.view.revision,proposalId:g.proposal!.id,accept:true})).rejects.toMatchObject({code:'NO_PROPOSAL'});expect(ok(await a.move('R',{type:'draw'})).game!.view.revision).toBe(1);
 });
 it('悔棋由对方批准，撤回整回合与连锁并保持版本单调递增',async()=>{
  const a=await setup();ok(await a.captain());const g=a.r.gameForSocket('R')!;expect(g.view.troopEffect?.kind).toBe('captain');ok(await a.control('R','request-undo'));await expect(a.answer('R',true)).rejects.toMatchObject({code:'PEER_ONLY'});const undone=ok(await a.answer('B',true)).game!;expect(undone.view.board).toEqual(a.initial.view.board);expect(a.r.gameForSocket('R')!.view.players.red.hand).toEqual(a.initial.view.players.red.hand);expect(undone.view.baseQueue).toEqual([]);expect(undone.view.troopEffect).toBeNull();expect(undone.view.revision).toBe(g.view.revision+1);expect(undone.canUndo).toBe(false);expect(undone.score.games).toBe(0);
 });
 it('悔棋恢复队长整个连锁，不只撤回最后一个技能动作',async()=>{
  const a=await setup();ok(await a.captain());ok(await a.move('R',{type:'skip'}));ok(await a.control('R','request-undo'));const g=ok(await a.answer('B',true)).game!;expect(g.view.board).toEqual(a.initial.view.board);expect(g.view.turn).toBe('red');expect(g.view.turnNumber).toBe(a.initial.view.turnNumber);
 });
 it('没有操作或对方已经行动，不能撤回此前自己的回合',async()=>{
  const a=await setup();await expect(a.control('R','request-undo')).rejects.toMatchObject({code:'UNDO_UNAVAILABLE'});ok(await a.move('R',{type:'draw'}));ok(await a.move('B',{type:'draw'}));await expect(a.control('R','request-undo')).rejects.toMatchObject({code:'UNDO_UNAVAILABLE'});
 });
 it('拒绝悔棋保留状态，不会泄露撤回快照和对手手牌',async()=>{
  const a=await setup();ok(await a.captain());const before=a.r.gameForSocket('R')!.view;ok(await a.control('R','request-undo'));const blue=a.r.gameForSocket('B')!;expect(blue).not.toHaveProperty('undo');expect(blue.view.players.red).not.toHaveProperty('hand');expect(JSON.stringify(blue)).not.toContain(a.r.gameForSocket('R')!.view.players.red.hand![0].id);const after=ok(await a.answer('B',false)).game!;expect(a.r.gameForSocket('R')!.view).toEqual(before);expect(after.proposal).toBeNull();
 });
 it('自然获胜计1分，终局不能再次认输或申请和棋',async()=>{
  const a=await setup('endgame');const tile=a.initial.view.players.red.hand!.find(t=>t.type===7)!;const g=ok(await a.move('R',{type:'place',tileId:tile.id,target:'HB'})).game!;expect(g.score).toEqual({red:1,blue:0,draws:0,games:1});await expect(a.control('B','resign')).rejects.toMatchObject({code:'MATCH_FINISHED'});await expect(a.control('B','offer-draw')).rejects.toMatchObject({code:'MATCH_FINISHED'});
 });
 it('保存失败不接受认输或悔棋，恢复后同一请求可重试',async()=>{
  class Faulty extends MemoryRoomStore{fail=false;override async save(c:string,r:unknown){if(this.fail)throw Error('offline');return super.save(c,r);}}
  const store=new Faulty(),a=await setup('battle',store);store.fail=true;await expect(a.control('R','resign')).rejects.toThrow('offline');expect(a.r.gameForSocket('R')!.view.result).toBeNull();expect(a.r.gameForSocket('R')!.score.games).toBe(0);store.fail=false;ok(await a.control('R','resign'));expect(a.r.gameForSocket('R')!.score.blue).toBe(1);
 });
 it('重启保留待同意申请、撤回快照和累计比分',async()=>{
  const a=await setup();ok(await a.captain());ok(await a.control('R','request-undo'));await a.r.disconnect('R');await a.r.disconnect('B');const restored=new RoomService(a.store);await restored.initialize();
  ok(await restored.execute('R2',{type:'resume',requestId:randomUUID(),session:a.red.session!}));ok(await restored.execute('B2',{type:'resume',requestId:randomUUID(),session:a.blue.session!}));const g=restored.gameForSocket('B2')!;expect(g.proposal?.kind).toBe('undo');const after=ok(await restored.execute('B2',{type:'proposal-answer',requestId:randomUUID(),matchId:g.matchId,expectedRevision:g.view.revision,proposalId:g.proposal!.id,accept:true})).game!;expect(after.view.board).toEqual(a.initial.view.board);expect(after.score.games).toBe(0);
 });
 it('双方离线默认5分钟过期，未过期可恢复；过期后不能加入旧房间',async()=>{
  let now=0;const store=new MemoryRoomStore(),r=new RoomService(store,{now:()=>now});await r.initialize();const run=(id:string,c:Record<string,unknown>)=>r.execute(id,{requestId:randomUUID(),...c} as Command);const a=ok(await run('R',{type:'create',nickname:'A'}));await r.disconnect('R');now=299999;await r.pruneExpired();expect(r.publicRoom(a.room!.code)).not.toBeNull();now=300000;await expect(run('B',{type:'join',nickname:'B',code:a.room!.code})).rejects.toMatchObject({code:'ROOM_NOT_FOUND'});expect(await store.load()).toEqual([]);
 });
 it('协议拒绝伪造认输身份和申请类型，过期棋局版本不能操作',async()=>{
  const a=await setup(),g=a.initial;expect(commandSchema.safeParse({type:'match-control',requestId:randomUUID(),operation:'resign',matchId:g.matchId,expectedRevision:0,actor:'blue'}).success).toBe(false);ok(await a.move('R',{type:'draw'}));await expect(a.run('R',{type:'match-control',operation:'resign',matchId:g.matchId,expectedRevision:0})).rejects.toMatchObject({code:'STALE_STATE'});
 });
});
