import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';

const calls: Array<[string, Record<string, unknown>]> = [];
mock.module('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string, args: Record<string, unknown>) => { calls.push([cmd, args]); return {}; },
}));
let stored: string | null = null;
Object.assign(globalThis, { localStorage: { getItem: () => stored, setItem: () => {} } });
const { waChatAction, waMarkRead, waStatusSeen } = await import('../../src/lib/tauri/wa');

for (const [value, expected] of [[null, true], ['on', true], ['off', false]] as const) {
  stored = value;
  calls.length = 0;
  await waMarkRead('a');
  await waChatAction('a', 'mark_read', null);
  await waStatusSeen('a', 'id');
  assert.deepEqual(calls.map(([cmd]) => cmd), ['wa_mark_read', 'wa_chat_action', 'wa_status_seen']);
  assert.deepEqual(calls.map(([, args]) => args.readReceipts), [expected, expected, expected]);
}
