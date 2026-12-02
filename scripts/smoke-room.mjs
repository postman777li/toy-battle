import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { io } from 'socket.io-client';
const base = new URL(process.argv[2] || '');
if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname)) throw new Error('HTTPS required');
const clients = [];
const command = async (s, value) => { const reply = await s.timeout(15000).emitWithAck('room.command', { ...value, requestId: randomUUID() }); assert.equal(reply.ok, true, reply.message); return reply; };
async function connect() { const s = io(base.origin, { transports: ['websocket'], extraHeaders: { Origin: base.origin }, reconnection: false, timeout: 15000 }); clients.push(s); await new Promise((resolve, reject) => { s.once('connect', resolve); s.once('connect_error', reject); }); return s; }
try {
 const health = await (await fetch(new URL('/health', base), { signal: AbortSignal.timeout(60000) })).json(); assert.equal(health.status, 'ok'); assert.equal(health.service, 'toy-battle');
 const ready = await (await fetch(new URL('/ready', base), { signal: AbortSignal.timeout(15000) })).json(); assert.equal(ready.status, 'ready');
 const one = await connect(), two = await connect();
 const first = await command(one, { type: 'create', nickname: '连接验收A' });
 const joined = await command(two, { type: 'join', nickname: '连接验收B', code: first.room.code });
 const synced = new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error('state sync timeout')), 15000); two.on('room.state', r => { if (r.allReady) { clearTimeout(timer); resolve(r); } }); });
 const a = await command(one, { type: 'ready', ready: true, expectedVersion: joined.room.version });
 const b = await command(two, { type: 'ready', ready: true, expectedVersion: a.room.version }); assert.equal(b.room.allReady, true); await synced;
 assert.equal(one.io.engine.transport.name, 'websocket'); assert.equal(two.io.engine.transport.name, 'websocket');
 one.disconnect(); const resumed = await connect(); const restored = await command(resumed, { type: 'resume', session: first.session }); assert.equal(restored.session.playerId, first.session.playerId);
 await command(resumed, { type: 'leave', expectedVersion: restored.room.version });
 await command(two, { type: 'leave', expectedVersion: restored.room.version + 1 });
 console.log(JSON.stringify({ status: 'passed', url: base.origin, health: true, storage: ready.storage, durable: ready.durable, transport: 'websocket', clients: 2, createJoin: true, readinessSync: true, resume: true, cleanup: true, scope: '本机两个独立协议客户端通过公网服务验收；不代替两台真实异地设备测试' }, null, 2));
} finally { clients.forEach(s => s.disconnect()); }
