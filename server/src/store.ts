import { Pool } from 'pg';
import { readFile } from 'node:fs/promises';
export interface RoomStore { readonly durable: boolean; initialize(): Promise<void>; load(): Promise<unknown[]>; save(code: string, room: unknown): Promise<void>; remove(code: string): Promise<void>; check(): Promise<boolean>; close(): Promise<void>; }
export class MemoryRoomStore implements RoomStore {
 readonly durable = false;
 private rows = new Map<string, unknown>();
 async initialize() {} async load() { return structuredClone([...this.rows.values()]); }
 async save(code: string, room: unknown) { this.rows.set(code, structuredClone(room)); }
 async remove(code: string) { this.rows.delete(code); } async check() { return true; } async close() {}
}
export class PostgresRoomStore implements RoomStore {
 readonly durable = true;
 private pool: Pool;
 constructor(connectionString: string) { this.pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 10000, idleTimeoutMillis: 30000, statement_timeout: 12000, query_timeout: 15000, application_name: 'toy-battle' }); this.pool.on('error', () => { console.error(JSON.stringify({ event: 'database_connection_error' })); }); }
 async initialize() { await this.pool.query(await readFile(new URL('../migrations/001-rooms.sql', import.meta.url), 'utf8')); }
 async load() { const result = await this.pool.query('SELECT snapshot FROM toy_battle_rooms'); return result.rows.map(row => row.snapshot); }
 async save(code: string, room: unknown) { await this.pool.query('INSERT INTO toy_battle_rooms(code,snapshot) VALUES($1,$2::jsonb) ON CONFLICT(code) DO UPDATE SET snapshot=EXCLUDED.snapshot, updated_at=now()', [code, JSON.stringify(room)]); }
 async remove(code: string) { await this.pool.query('DELETE FROM toy_battle_rooms WHERE code=$1', [code]); }
 async check() { try { await this.pool.query('SELECT 1'); return true; } catch { return false; } }
 async close() { await this.pool.end(); }
}
