import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const banner = readFileSync(new URL('../../src/components/whatsapp/SyncBanner.svelte', import.meta.url), 'utf8');

test('el aviso de carga pide tener WhatsApp en pantalla, cargando y detenido', () => {
  expect(banner).toContain('{chatLabel} · Abre WhatsApp en el teléfono y déjalo en pantalla hasta terminar');
  expect(banner).toContain('{chatLabel}. Abre WhatsApp en el teléfono para reanudar la carga');
  expect(banner).not.toContain('Deja el teléfono con internet');
});
