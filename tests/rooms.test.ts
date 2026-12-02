import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';
import { createApplication } from '../server/src/app';
import { MemoryRoomStore } from '../server/src/store';
import { RoomService } from '../server/src/rooms';
import type { Reply } from '../shared/src';
const cleanup:Array<()=>Promise<void>>=[];
afterEach(async()=>{for(const close of cleanup.splice(0).reverse())await close();});
async function setup(){const app=await createApplication();await new Promise<void>(r=>app.server.listen(0,'127.0.0.1',r));const address=app.server.address() as {port:number};const url=`http://127.0.0.1:${address.port}`;cleanup.push(app.close);return{...app,url};}
async function client(url:string){const s=io(url,{transports:['websocket'],forceNew:true});await new Promise<void>((r,j)=>{s.once('connect',r);s.once('connect_error',j);});cleanup.push(async()=>{s.disconnect();});return s;}
async function cmd(s:Socket,c:Record<string,unknown>){return await s.timeout(2000).emitWithAck('room.command',{requestId:randomUUID(),...c}) as Reply;}
function success(r:Reply){if(!r.ok)throw new Error(r.message);return r;}
describe('真实 Socket.IO 房间协议',()=>{
 it('生产同源浏览器可在不带 Origin 的轮询握手后连接',async()=>{const a=await createApplication({production:true,origins:['https://toy.example']});cleanup.push(a.close);await new Promise<void>(r=>a.server.listen(0,'127.0.0.1',r));const port=(a.server.address() as {port:number}).port;const s=io(`http://127.0.0.1:${port}`,{transports:['polling'],reconnection:false,extraHeaders:{'Sec-Fetch-Site':'same-origin'}});cleanup.push(async()=>{s.disconnect();});await new Promise<void>((r,j)=>{s.once('connect',r);s.once('connect_error',j);});expect(success(await cmd(s,{type:'create',nickname:'同源'})).room!.players).toHaveLength(1);});
 it('创建、加入、双人准备、满员拒绝、离开转移房主与删除',async()=>{
  const a=await setup(),one=await client(a.url),two=await client(a.url),three=await client(a.url);
  const created=success(await cmd(one,{type:'create',nickname:'红方'}));const code=created.room!.code;
  const joined=success(await cmd(two,{type:'join',nickname:'蓝方',code}));expect(joined.room!.players).toHaveLength(2);
  expect(await cmd(three,{type:'join',nickname:'旁观',code})).toMatchObject({ok:false,code:'ROOM_FULL'});
  const red=success(await cmd(one,{type:'ready',ready:true,expectedVersion:joined.room!.version}));
  const blue=success(await cmd(two,{type:'ready',ready:true,expectedVersion:red.room!.version}));expect(blue.room!.allReady).toBe(true);
  expect(JSON.stringify(blue.room)).not.toMatch(/token|Hash/);
  success(await cmd(one,{type:'leave',expectedVersion:blue.room!.version}));expect(a.rooms.publicRoom(code)!.hostId).toBe(joined.session!.playerId);
  success(await cmd(two,{type:'leave',expectedVersion:a.rooms.publicRoom(code)!.version}));expect(a.rooms.publicRoom(code)).toBeNull();
 });
 it('相同请求重放不重复创建；冲突编号、过期版本和非法请求拒绝',async()=>{
  const a=await setup(),s=await client(a.url),requestId=randomUUID();
  const first=success(await cmd(s,{type:'create',nickname:'甲',requestId}));
  expect(await cmd(s,{type:'create',nickname:'甲',requestId})).toEqual(first);
  expect(await cmd(s,{type:'create',nickname:'乙',requestId})).toMatchObject({code:'REQUEST_ID_REUSED'});
  expect(await cmd(s,{type:'ready',ready:true,expectedVersion:0})).toMatchObject({code:'STALE_STATE'});
  expect(await cmd(s,{type:'create',nickname:'',unexpected:true})).toMatchObject({code:'INVALID_REQUEST'});
 });
 it('重连恢复座位、轮换凭证、旧连接被替换且旧凭证失效',async()=>{
  const a=await setup(),s=await client(a.url),first=success(await cmd(s,{type:'create',nickname:'甲'}));
  const next=await client(a.url);const replaced=new Promise<void>(r=>s.once('session.replaced',r));
  const resumed=success(await cmd(next,{type:'resume',session:first.session}));await replaced;
  expect(resumed.session!.playerId).toBe(first.session!.playerId);expect(resumed.session!.token).not.toBe(first.session!.token);
  const third=await client(a.url);expect(await cmd(third,{type:'resume',session:first.session})).toMatchObject({code:'SESSION_EXPIRED'});
  next.disconnect();await new Promise(r=>setTimeout(r,50));await a.rooms.idle();expect(a.rooms.publicRoom(first.room!.code)!.players[0].online).toBe(false);
 });
 it('健康检查与预览存储标识',async()=>{const a=await setup();expect(await(await fetch(a.url+'/health')).json()).toMatchObject({status:'ok'});expect(await(await fetch(a.url+'/ready')).json()).toMatchObject({durable:false,storage:'memory-preview'});});
 it('生产连接拒绝外站 Origin',async()=>{const a=await createApplication({production:true,origins:['https://toy.example']});cleanup.push(a.close);await new Promise<void>(r=>a.server.listen(0,'127.0.0.1',r));const port=(a.server.address() as {port:number}).port;const s=io(`http://127.0.0.1:${port}`,{transports:['websocket'],reconnection:false,extraHeaders:{Origin:'https://evil.example'}});cleanup.push(async()=>{s.disconnect();});expect(await new Promise<boolean>(r=>{s.once('connect',()=>r(false));s.once('connect_error',()=>r(true));})).toBe(true);});
});
describe('存储原子性与恢复',()=>{
 it('保存失败不留下半个座位',async()=>{class Failing extends MemoryRoomStore{override async save(){throw new Error('offline');}}const s=new RoomService(new Failing());await s.initialize();await expect(s.execute('a',{type:'create',nickname:'甲',requestId:randomUUID()})).rejects.toThrow('offline');expect(s.roomCode('a')).toBeUndefined();});
 it('重新载入保留座位、清除在线状态并能恢复身份',async()=>{const store=new MemoryRoomStore(),a=new RoomService(store);await a.initialize();const first=success(await a.execute('a',{type:'create',nickname:'甲',requestId:randomUUID()}));const b=new RoomService(store);await b.initialize();expect(b.publicRoom(first.room!.code)!.players[0].online).toBe(false);const r=success(await b.execute('b',{type:'resume',session:first.session!,requestId:randomUUID()}));expect(r.room!.players[0].online).toBe(true);});
});
