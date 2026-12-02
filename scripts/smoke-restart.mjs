import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createInterface} from 'node:readline';
import {io} from 'socket.io-client';
const base=new URL(process.argv[2]);
const peers=[{},{}], sockets=[];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function connect(p){p.s=io(base.origin,{transports:['websocket'],forceNew:true,reconnection:false,extraHeaders:{Origin:base.origin},timeout:30000});sockets.push(p.s);await new Promise((r,j)=>{p.s.once('connect',r);p.s.once('connect_error',j);});}
async function cmd(p,c){const r=await p.s.timeout(20000).emitWithAck('room.command',{requestId:randomUUID(),...c});assert.equal(r.ok,true,r.message);if(r.session)p.session=r.session;if(r.game)p.game=r.game;return r;}
let last;
try{
 const ready=await(await fetch(new URL('/ready',base))).json();assert.equal(ready.durable,true);
 for(const p of peers)await connect(p);
 let r=await cmd(peers[0],{type:'create',nickname:'重启验收A',mode:'normal'});const code=r.room.code;
 r=await cmd(peers[1],{type:'join',nickname:'重启验收B',code});
 for(const p of peers)r=await cmd(p,{type:'ready',ready:true,expectedVersion:r.room.version});
 r=await cmd(peers[0],{type:'start',expectedVersion:r.room.version});
 for(const p of peers)await cmd(p,{type:'sync'});
 // Prefer a pending troop/base effect, otherwise a confirmed stack/turn state.
 for(let n=0;n<60;n++){
  const g=peers[0].game, p=peers[g.view.turn==='red'?0:1];
  const v=p.game.view,l=v.legal,plays=l.placements.flatMap(x=>x.targets.map(target=>({type:'place',tileId:x.tileId,target})));
  let action;
  if(v.phase==='turn')action=plays.find(x=>/^S/.test(x.target))??plays[0]??{type:'draw'};
  else if(l.effect?.kind==='captain')action=plays[0]??{type:'skip'};
  else if(l.effect?.kind==='return-own')action={type:'skip'};
  else action=l.effect?.targets.length?{type:'resolve',target:l.effect.targets[0]}:{type:'resolve'};
  const body={type:'game-action',requestId:randomUUID(),matchId:p.game.matchId,expectedRevision:v.revision,action};
  await cmd(p,body);last={index:peers.indexOf(p),body};
  for(const q of peers)await cmd(q,{type:'sync'});
  if(peers[0].game.view.phase!=='turn'||peers[0].game.view.result||n===15)break;
  await sleep(650);
 }
 const before=peers.map(p=>structuredClone(p.game));
 console.log(JSON.stringify({status:'READY_FOR_RESTART',room:code,revision:before[0].view.revision,phase:before[0].view.phase,queuedBases:before[0].view.baseQueue.length}));
 // The operator restarts the actual Render service, then sends a newline.
 const rl=createInterface({input:process.stdin});await new Promise(r=>rl.once('line',r));rl.close();
 for(const p of peers){p.s.disconnect();await connect(p);await cmd(p,{type:'resume',session:p.session});}
 for(let i=0;i<2;i++){
  const p=peers[i];await cmd(p,{type:'sync'});assert.equal(p.game.durable,true);assert.equal(p.game.paused,false);assert.equal(p.game.matchId,before[i].matchId);assert.deepEqual(p.game.view,before[i].view);assert.deepEqual(p.game.log,before[i].log);
 }
 const repeated=await cmd(peers[last.index],last.body);assert.equal(repeated.game.view.revision,before[0].view.revision);
 r=await cmd(peers[0],{type:'sync'});await cmd(peers[0],{type:'leave',expectedVersion:r.room.version});
 console.log(JSON.stringify({status:'passed',realServerRestart:true,privateHandsAndDeckPreserved:true,effectAndBoardPreserved:true,successfulRequestDeduplicated:true,revision:before[0].view.revision,phase:before[0].view.phase,cleanup:true}));
}finally{for(const s of sockets)s.disconnect();}
