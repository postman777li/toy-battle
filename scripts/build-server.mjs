import { build } from 'esbuild';
await build({ entryPoints: ['server/src/main.ts'], bundle: true, platform: 'node', target: 'node24', format: 'esm', outfile: 'server/dist/main.mjs', external: ['express', 'socket.io', 'pg'], sourcemap: true });
