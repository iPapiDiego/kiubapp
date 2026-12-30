import { afterEach, describe, expect, test } from 'bun:test';
import { logger } from '../../src/lib/logger';

const prior = {
  window: (globalThis as Record<string, unknown>).window,
  error: console.error,
  warn: console.warn,
  info: console.info,
};

afterEach(() => {
  for (const key of ['window'] as const) {
    if (prior[key] === undefined) delete (globalThis as Record<string, unknown>)[key];
    else (globalThis as Record<string, unknown>)[key] = prior[key];
  }
  console.error = prior.error;
  console.warn = prior.warn;
  console.info = prior.info;
});

describe('logger del frontend', () => {
  test('mantiene la salida de consola de siempre', () => {
    const lines: string[] = [];
    console.error = (message: string) => lines.push(`error:${message}`);
    console.warn = (message: string) => lines.push(`warn:${message}`);
    console.info = (message: string) => lines.push(`info:${message}`);
    logger.info('hola');
    logger.warn('cuidado');
    logger.error('fallo');
    expect(lines).toEqual(['info:[kiubapp] hola', 'warn:[kiubapp] cuidado', 'error:[kiubapp] fallo']);
  });

  test('en Tauri registra solo un código cerrado y nunca el mensaje', async () => {
    const calls: { command: string; args: unknown }[] = [];
    (globalThis as Record<string, unknown>).window = {
      __TAURI_INTERNALS__: {
        invoke: async (command: string, args: unknown) => {
          calls.push({ command, args });
        },
      },
    };
    console.error = () => {};
    logger.error('mensaje privado Ana /Users/diego +34 600 123 456 1234@s.whatsapp.net');
    logger.error('updater_offline');
    logger.warn('solo aviso');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).toEqual([
      { command: 'record_failure', args: { code: 'other' } },
      { command: 'record_failure', args: { code: 'updater_offline' } },
    ]);
    expect(JSON.stringify(calls)).not.toContain('Ana');
    expect(JSON.stringify(calls)).not.toContain('600');
    expect(JSON.stringify(calls)).not.toContain('/Users/');
  });
});
