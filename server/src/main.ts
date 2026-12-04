import { createApplication } from './app.js';
import { MemoryRoomStore, PostgresRoomStore } from './store.js';
const production = process.env.NODE_ENV === 'production';
if (production && !process.env.DATABASE_URL && process.env.ALLOW_MEMORY_PREVIEW !== 'true') { console.error(JSON.stringify({ event: 'startup_failed', reason: 'DATABASE_URL_required_unless_explicit_preview' })); process.exit(1); }
const port = Number(process.env.PORT ?? 3001); if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const idleMinutes = Number(process.env.ROOM_IDLE_MINUTES ?? 5);
if (!Number.isFinite(idleMinutes) || idleMinutes < 1 || idleMinutes > 60) throw new Error('Invalid ROOM_IDLE_MINUTES');
try {
 const base = process.env.PUBLIC_BASE_URL || process.env.RENDER_EXTERNAL_URL;
 const origins = [base, ...(process.env.TRUSTED_ORIGINS ?? '').split(',')].filter((x): x is string => Boolean(x)).map(x => new URL(x.trim()).origin);
 const application = await createApplication({ production, origins, roomOptions: {idleTtlMs: idleMinutes * 60000}, uiPreview: !production || process.env.ENABLE_LOCAL_DEMO==='true' || process.env.ALLOW_MEMORY_PREVIEW==='true', store: process.env.DATABASE_URL ? new PostgresRoomStore(process.env.DATABASE_URL) : new MemoryRoomStore() });
 application.server.listen(port, process.env.HOST ?? '0.0.0.0', () => { console.log(JSON.stringify({ event: 'server_started', port, durable: application.store.durable, stage: 'castle-online' })); });
 let shuttingDown = false;
 for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { if (shuttingDown) return; shuttingDown = true; const timer = setTimeout(() => process.exit(1), 25000); timer.unref(); void application.close().then(() => { clearTimeout(timer); process.exit(0); }); });
} catch { console.error(JSON.stringify({ event: 'startup_failed', reason: 'configuration_or_database_unavailable' })); process.exit(1); }
