import {describe,it,expect} from 'vitest';
import {randomUUID} from 'node:crypto';
import {RoomService} from '../server/src/rooms';
import {MemoryRoomStore} from '../server/src/store';
import type {Command,Reply} from '../shared/src';
const ok=(r:Reply)=>{if(!r.ok)throw Error(r.message);return r;};
const run=(r:RoomService,id:string,c:Record<string,unknown>)=>r.execute(id,{requestId:randomUUID(),...c} as Command);
describe('离线房间保存期限',()=>{
 it('在线房间不清理，双方离线满期限才删除数据库记录',async()=>{
  let now=1000;const store=new MemoryRoomStore(),r=new RoomService(store,{now:()=>now,idleTtlMs:100});await r.initialize();
  const a=ok(await run(r,'A',{type:'create',nickname:'A'}));now=2000;await r.pruneExpired();expect(r.publicRoom(a.room!.code)).not.toBeNull();
  await r.disconnect('A');now=2099;await r.pruneExpired();expect(r.publicRoom(a.room!.code)).not.toBeNull();now=2100;await r.pruneExpired();expect(r.publicRoom(a.room!.code)).toBeNull();expect(await store.load()).toEqual([]);
 });
 it('有效期内重启保留身份，过期恢复拒绝且移除持久快照',async()=>{
  let now=1000;const store=new MemoryRoomStore(),options={now:()=>now,idleTtlMs:100};const r=new RoomService(store,options);await r.initialize();const a=ok(await run(r,'A',{type:'create',nickname:'A'}));await r.disconnect('A');
  now=1050;const restored=new RoomService(store,options);await restored.initialize();expect(restored.publicRoom(a.room!.code)).not.toBeNull();
  now=1101;await expect(run(restored,'B',{type:'resume',session:a.session})).rejects.toMatchObject({code:'ROOM_NOT_FOUND'});expect(await store.load()).toEqual([]);
 });
 it('清理保存失败保留房间，下次可重试',async()=>{
  class Faulty extends MemoryRoomStore{fail=false;override async remove(code:string){if(this.fail)throw Error('offline');return super.remove(code);}}
  let now=0;const store=new Faulty(),r=new RoomService(store,{now:()=>now,idleTtlMs:100});await r.initialize();const a=ok(await run(r,'A',{type:'create',nickname:'A'}));await r.disconnect('A');now=101;store.fail=true;await expect(r.pruneExpired()).rejects.toThrow();expect(r.publicRoom(a.room!.code)).not.toBeNull();store.fail=false;await r.pruneExpired();expect(r.publicRoom(a.room!.code)).toBeNull();
 });
 it('启动清理已经过期的快照，旧快照缺少活动时间仍能恢复',async()=>{
  let now=1000;const store=new MemoryRoomStore(),r=new RoomService(store,{now:()=>now});await r.initialize();const a=ok(await run(r,'A',{type:'create',nickname:'A'}));const rows=await store.load() as any[];delete rows[0].lastActiveAt;await store.save(a.room!.code,rows[0]);
  now=1050;const next=new RoomService(store,{now:()=>now,idleTtlMs:100});await next.initialize();expect(next.publicRoom(a.room!.code)?.players[0].online).toBe(false);
  now=1100;const last=new RoomService(store,{now:()=>now,idleTtlMs:100});await last.initialize();expect(last.publicRoom(a.room!.code)).toBeNull();
 });
});
