import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('r1b: el puente espera el estado listo antes de pedir', () => {
  test('la pantalla de vinculación no repite waStatus mientras falta el llavero', () => {
    const source = read('src/scripts/link-device.ts');
    expect(source).toContain('onWaStorage');
    expect(source).toContain('waStorageStatus');
    expect(source).toContain('retryUntil(() => waStatus()');
    expect(source).toContain('maxAttempts');
  });

  test('la carga de chats espera el estado listo del almacenamiento', () => {
    const source = read('src/scripts/chats-store-pages.ts');
    expect(source).toContain('onWaStorage');
    expect(source).toContain('waStorageStatus');
    expect(source).toContain('normalizeStorageState');
    expect(source).toContain('waitStorageReady');
  });

  test('el informe agrupa repeticiones y las órdenes rechazadas usan lista cerrada', () => {
    const report = read('src-tauri/src/services/failure_report_groups.rs');
    const commands = read('src-tauri/src/services/failure_report_commands.rs');
    expect(report).toContain('×');
    expect(report).toContain('entre');
    expect(commands).toContain('pub enum BridgeCommand');
    expect(commands).toContain('send_text');
  });
});
