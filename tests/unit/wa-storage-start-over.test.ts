import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = (path: string): string => readFileSync(new URL(path, root), 'utf8');

/** M3: el comando nuevo, con su wrapper como los demás wa_storage_*. */
describe('wa_storage_start_over', () => {
  test('el wrapper invoca el comando', () => {
    // En un proceso aparte: mock.module es global y contaminaría otras pruebas.
    const script = `
      import { mock } from 'bun:test';
      const calls = [];
      mock.module('@tauri-apps/api/core', () => ({ invoke: async (...args) => { calls.push(args); } }));
      mock.module('@tauri-apps/api/event', () => ({ listen: async () => () => {} }));
      const api = await import('./src/lib/tauri/wa-storage.ts');
      await api.waStorageStartOver();
      console.log(JSON.stringify(calls));
    `;
    const file = new URL(`.wa-start-over-${process.pid}.mjs`, root);
    const fs = require('node:fs') as typeof import('node:fs');
    fs.writeFileSync(file, script);
    try {
      const run = Bun.spawnSync([process.execPath, file.pathname], { cwd: root.pathname, timeout: 30_000 });
      expect(run.exitCode).toBe(0);
      expect(run.stdout.toString().trim()).toBe('[["wa_storage_start_over"]]');
    } finally {
      fs.rmSync(file, { force: true });
    }
  });

  test('el comando está registrado, exige app desbloqueada y confirmación nativa', () => {
    expect(read('src-tauri/src/lib.rs')).toContain('commands::wa_storage::wa_storage_start_over');
    const command = read('src-tauri/src/commands/wa_storage.rs');
    const start = command.indexOf('fn wa_storage_start_over');
    expect(start).toBeGreaterThan(-1);
    expect(command.slice(start)).toContain('authorize(');
    expect(command).toMatch(/blocking_show|\.show\(|confirm/);
  });
});
