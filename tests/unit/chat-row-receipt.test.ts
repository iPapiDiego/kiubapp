import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const row = readFileSync(join(import.meta.dir, '../../src/components/whatsapp/ChatRow.svelte'), 'utf8');

describe('envío fallido en la lista de chats', () => {
  test('muestra icono de error con etiqueta accesible, no un reloj', () => {
    expect(row).toContain("failed: 'No se pudo enviar'");
    expect(row).toContain("if (lastStatus === 'failed') return 'error';");
    expect(row).toContain("lastStatus === 'failed' ? 'text-error'");
  });
});
