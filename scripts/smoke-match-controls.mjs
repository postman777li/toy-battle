import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {io} from 'socket.io-client';
const base=new URL(process.argv[2]),peers=[{},{}],sockets=[];
async function connect(p){p.s=io(base.origin,{transports:['websocket'],forceNew:true,reconnection:false,extraHeaders:{Origin:base.origin},timeout:30000});sockets.push(p.s);await new Promise((r,j)=>{p.s.once('connect',r);p.s.once('connect_error',j);});}
async function cmd(p,c){const r=await p.s.timeout(20000).emitWithAck('room.command',{requestId:randomUUID(),...c});assert.equal(r.ok,true,r.message);if(r.session)p.session=r.session;p.game=r.game;p.room=r.room;return r;}
async function sync(){for(const p of peers)await cmd(p,{type:'sync'});const [a,b]=peers;assert.deepEqual(a.game.score,b.game.score);assert.equal(a.game.view.revision,b.game.view.revision);assert.equal('hand'in a.game.view.players.blue,false);assert.equal('hand'in b.game.view.players.red,false);assert.equal('undo'in a.game,false);}
async function control(p,operation){await cmd(p,{type:'match-control',operation,matchId:p.game.matchId,expectedRevision:p.game.view.revision});await sync();}
async function answer(p,accept){await cmd(p,{type:'proposal-answer',accept,matchId:p.game.matchId,expectedRevision:p.game.view.revision,proposalId:p.game.proposal.id});await sync();}
async function rematch(){let r=await cmd(peers[0],{type:'rematch',expectedVersion:peers[0].room.version});await cmd(peers[1],{type:'rematch',expectedVersion:r.room.version});await sync();}
let cleaned=false;
try{
 const health=await(await fetch(new URL('/health',base),{signal:AbortSignal.timeout(60000)})).json();assert.equal(health.version,'0.8.0');
 const info=await(await fetch(new URL('/api/info',base))).json();assert.equal(info.offlineExpiryMinutes,5);
 for(const p of peers)await connect(p);
 let r=await cmd(peers[0],{type:'create',nickname:'功能验收A'});const oldCode=r.room.code;
 r=await cmd(peers[1],{type:'join',nickname:'功能验收B',code:oldCode});for(const p of peers)r=await cmd(p,{type:'ready',ready:true,expectedVersion:r.room.version});await cmd(peers[0],{type:'start',expectedVersion:r.room.version});await sync();
 const actor=peers[0].game.view.turn==='red'?peers[0]:peers[1],opponent=peers.find(p=>p!==actor),before=structuredClone(actor.game.view);
 await cmd(actor,{type:'game-action',matchId:actor.game.matchId,expectedRevision:actor.game.view.revision,action:{type:'draw'}});await sync();
 await control(actor,'request-undo');await answer(opponent,true);assert.deepEqual(actor.game.view.board,before.board);assert.deepEqual(actor.game.view.players[actor.game.viewer].hand,before.players[actor.game.viewer].hand);assert.equal(actor.game.view.turn,before.turn);assert.equal(actor.game.view.revision,2);
 await control(actor,'offer-draw');await answer(opponent,false);assert.equal(actor.game.view.result,null);
 await control(opponent,'offer-draw');await answer(actor,true);assert.equal(actor.game.view.result.reason,'agreed-draw');assert.deepEqual(actor.game.score,{red:.5,blue:.5,draws:1,games:1});await rematch();
 const body={type:'match-control',operation:'resign',matchId:actor.game.matchId,expectedRevision:0,requestId:randomUUID()};await cmd(actor,body);await sync();assert.equal(opponent.game.score[opponent.game.viewer],1.5);assert.equal(actor.game.score.games,2);await cmd(actor,body);await sync();assert.equal(actor.game.score.games,2);await rematch();
 opponent.s.disconnect();await new Promise(r=>setTimeout(r,500));await cmd(actor,{type:'leave',expectedVersion:0});assert.equal(actor.room,null);
 r=await cmd(actor,{type:'create',nickname:'离开后同连接重开'});assert.notEqual(r.room.code,oldCode);await cmd(actor,{type:'leave'});cleaned=true;
 console.log(JSON.stringify({status:'passed',url:base.origin,version:health.version,offlineExpiryMinutes:info.offlineExpiryMinutes,undoConsent:true,drawRejected:true,drawAgreed:true,resign:true,scoreAcrossRematches:true,duplicateScorePrevented:true,leaveWhilePeerOffline:true,staleVersionLeave:true,newRoomSameConnection:true,privateViews:true,cleanup:true},null,2));
}finally{if(!cleaned)for(const p of peers)if(p.s?.connected)await cmd(p,{type:'leave'}).catch(()=>{});for(const s of sockets)s.disconnect();}
