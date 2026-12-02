const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..');
const map=JSON.parse(fs.readFileSync(path.join(root,'maps/castle-field.json'),'utf8'));
const nodes=new Map(map.nodes.map(n=>[n.id,n]));
assert.equal(nodes.size,map.nodes.length,'Node IDs must be unique');
assert.equal(nodes.size,17);assert.equal(map.edges.length,24);assert.equal(map.regions.length,8);
assert.equal(map.nodes.filter(n=>n.kind==='headquarters').length,2);
assert.equal(map.nodes.filter(n=>n.kind==='special').length,4);
assert.equal(map.nodes.filter(n=>n.kind==='base').length,11);
const adjacency=new Map([...nodes.keys()].map(id=>[id,[]]));
const edgeKeys=new Set();const key=(a,b)=>[a,b].sort().join('|');
for(const [a,b] of map.edges){assert(nodes.has(a)&&nodes.has(b),'Edge endpoint missing');assert.notEqual(a,b);assert(!edgeKeys.has(key(a,b)),'Duplicate undirected edge');edgeKeys.add(key(a,b));adjacency.get(a).push(b);adjacency.get(b).push(a)}
for(const n of nodes.values())for(const v of Object.values(n.position))assert(Number.isFinite(v)&&v>=0&&v<=1,'Position out of range');
const seen=new Set(['HR']);const queue=['HR'];for(let i=0;i<queue.length;i++)for(const v of adjacency.get(queue[i]))if(!seen.has(v)){seen.add(v);queue.push(v)}assert.equal(seen.size,17,'Graph must be connected');
assert.deepEqual([...adjacency.get('HR')].sort(),['T1','T2']);assert.deepEqual([...adjacency.get('HB')].sort(),['B1','B2']);
assert(!edgeKeys.has(key('M1','M2'))&&!edgeKeys.has(key('M2','M3')),'River is not a horizontal road');
const canonical=cycle=>{const variants=[];for(const c of [cycle,[...cycle].reverse()])for(let i=0;i<c.length;i++)variants.push([...c.slice(i),...c.slice(0,i)].join('|'));return variants.sort()[0]};
const regionKeys=new Set();for(const r of map.regions){assert(!regionKeys.has(canonical(r.boundaryNodes)));regionKeys.add(canonical(r.boundaryNodes));assert.equal(new Set(r.boundaryNodes).size,r.boundaryNodes.length);for(let i=0;i<r.boundaryNodes.length;i++)assert(edgeKeys.has(key(r.boundaryNodes[i],r.boundaryNodes[(i+1)%r.boundaryNodes.length])),'Region boundary must follow real edges');assert.deepEqual(r.requiredBases,r.boundaryNodes.filter(id=>nodes.get(id).kind!=='headquarters'));assert(Number.isInteger(r.medals)&&r.medals>0)}
// Enumerate planar embedding half-edge faces independently of the declared region list.
const around=new Map([...adjacency].map(([id,neighbors])=>{const p=nodes.get(id).position;return [id,[...neighbors].sort((a,b)=>{const pa=nodes.get(a).position,pb=nodes.get(b).position;return Math.atan2(pa.y-p.y,pa.x-p.x)-Math.atan2(pb.y-p.y,pb.x-p.x)})]}));
const visited=new Set(),faces=[];for(const [a,b] of map.edges)for(const [u0,v0] of [[a,b],[b,a]]){if(visited.has(u0+'>'+v0))continue;let u=u0,v=v0;const face=[];for(let i=0;i<100;i++){const k=u+'>'+v;if(visited.has(k)){assert.equal(k,u0+'>'+v0);break}visited.add(k);face.push(u);const next=around.get(v),j=next.indexOf(u),w=next[(j-1+next.length)%next.length];u=v;v=w}faces.push(face)}
assert.equal(visited.size,48);assert.equal(faces.length,9);const faceKeys=new Set(faces.map(canonical));for(const k of regionKeys)assert(faceKeys.has(k),'Declared region is not an elementary face');assert.equal(map.edges.length-map.nodes.length+1,8,'Euler bounded-face count');
const mirror={HR:'HB',HB:'HR',T1:'B2',T2:'B1',B1:'T2',B2:'T1',U1:'L2',U2:'L1',L1:'U2',L2:'U1',S1:'S4',S2:'S3',S3:'S2',S4:'S1',M1:'M3',M3:'M1',M2:'M2'};for(const [a,b] of map.edges)assert(edgeKeys.has(key(mirror[a],mirror[b])),'Rotational topology symmetry');
for(const r of map.regions){const mirrored=canonical(r.boundaryNodes.map(n=>mirror[n]));const partner=map.regions.find(q=>canonical(q.boundaryNodes)===mirrored);assert(partner&&partner.medals===r.medals,'Region medals must respect rotational symmetry')}
assert.equal(map.regions.reduce((sum,r)=>sum+r.medals,0),14);assert.deepEqual(map.medalGoal,{red:7,blue:7});
const report={status:'passed',nodes:17,headquarters:2,specialBases:4,ordinaryBases:11,edges:24,regions:8,totalMedals:14,planarFaces:9,halfEdges:48,connected:true,regionBoundariesMatchFaces:true,rotationalTopologyAndMedals:true,openingAdjacentBases:{red:['T1','T2'],blue:['B1','B2']},scope:'地图数据结构与拓扑校验；不代表尚未实现的规则引擎测试已经通过。'};
fs.writeFileSync(path.join(root,'docs/review/castle-validation.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
