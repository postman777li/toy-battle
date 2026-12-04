import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const base=new URL(process.argv[2]||'');
if(base.protocol!=='https:'&&!['localhost','127.0.0.1'].includes(base.hostname))throw new Error('HTTPS required');
let token;
async function api(path,method='GET',body){const response=await fetch(new URL(`/api/demo${path}`,base),{method,headers:{'Content-Type':'application/json',Origin:base.origin,...(token?{Authorization:`Bearer ${token}`}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(20000)});if(response.status===204)return;const data=await response.json();assert.equal(response.ok,true,data.message??'Trial request failed');return data;}
async function move(snapshot,action){return api('/action','POST',{requestId:randomUUID(),expectedRevision:snapshot.view.revision,action});}
try{
 const health=await(await fetch(new URL('/health',base),{signal:AbortSignal.timeout(60000)})).json();assert.match(health.version,/^0\.[5678]\./);
 let s=await api('/sessions','POST',{scenario:'battle',mode:'normal'});token=s.token;
 assert.equal(s.viewer,'red');assert.equal('hand'in s.view.players.blue,false);assert.equal('supply'in s.view.players.red,false);
 const captain=s.view.players.red.hand.find(t=>t.type===2);s=await move(s,{type:'place',tileId:captain.id,target:'S1'});assert.equal(s.view.troopEffect.kind,'captain');
 const iron=s.view.players.red.hand.find(t=>t.type===3);s=await move(s,{type:'place',tileId:iron.id,target:'M1'});assert.equal(s.view.players.red.medals,1);assert.equal(s.view.troopEffect.kind,'remove-enemy');
 s=await move(s,{type:'resolve',target:'L1'});assert.equal(s.view.phase,'base');assert.equal(s.view.discard.at(-1).type,7);
 s=await move(s,{type:'resolve',target:'M1'});assert.equal(s.viewer,'blue');assert.equal('hand'in s.view.players.red,false);assert.equal(s.view.players.blue.hand.length,4);
 const restored=await api('/state');assert.equal(restored.view.revision,s.view.revision);
 console.log(JSON.stringify({status:'passed',url:new URL('/demo',base).href,version:health.version,create:true,place:true,captainChain:true,immediateMedal:true,removeTop:true,castleReturn:true,seatHandoff:true,privateProjection:true,refreshState:true,scope:'同机试玩HTTP通路；不是远程双座位对局验收。'},null,2));
}finally{if(token)await api('/session','DELETE').catch(()=>{});}
