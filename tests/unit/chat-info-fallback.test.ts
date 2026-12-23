import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadLocalCounts, loadPanelPhoto } from '../../src/components/whatsapp/info/panel-data';
import type { GalleryResult } from '../../src/types/wa';

function photos(thumb: Promise<string | null>, full: Promise<string | null>) {
  const shown: [string, boolean][] = [];
  loadPanelPhoto('demo', (url, big) => shown.push([url, big]), { thumb: () => thumb, full: () => full });
  return shown;
}
const page = (ids: string[], next: string | null): GalleryResult =>
  ({ items: ids.map((id) => ({ message: { id } })), next_before: next }) as GalleryResult;

describe('foto del panel', () => {
  test('muestra la miniatura y la cambia por la grande', async () => {
    const full = Promise.withResolvers<string | null>();
    const shown = photos(Promise.resolve('mini'), full.promise);
    await Bun.sleep(0);
    expect(shown).toEqual([['mini', false]]);
    full.resolve('grande');
    await Bun.sleep(0);
    expect(shown).toEqual([['mini', false], ['grande', true]]);
  });

  test('si la grande falla se queda la miniatura; una miniatura tardía no pisa la grande', async () => {
    const failed = photos(Promise.resolve('mini'), Promise.reject(new Error('x')));
    const late = Promise.withResolvers<string | null>();
    const big = photos(late.promise, Promise.resolve('grande'));
    await Bun.sleep(0);
    late.resolve('mini');
    await Bun.sleep(0);
    expect(failed).toEqual([['mini', false]]);
    expect(big).toEqual([['grande', true]]);
  });
});

describe('sin chat_info', () => {
  test('cuenta la multimedia y los destacados de la base local', async () => {
    const counts = await loadLocalCounts('demo', {
      media: async (_jid, before) => (before ? page(['c'], null) : page(['a', 'b'], '2')),
      starred: async () => page(['s'], null),
    });
    expect(counts).toEqual({ media: 3, starred: 1 });
  });

  test('lo que no se pueda leer queda como no disponible', async () => {
    const counts = await loadLocalCounts('demo', {
      media: async () => page(['a'], null),
      starred: async () => { throw new Error('x'); },
    });
    expect(counts).toEqual({ media: 1, starred: null });
  });

  test('el panel no esconde Multimedia y Destacados tras el aviso', () => {
    const panel = readFileSync(join(import.meta.dir, '../../src/components/whatsapp/info/ChatInfoPanel.svelte'), 'utf8');
    expect(panel).not.toContain('{:else if current}');
    expect(panel).toContain('loadPanelPhoto(');
  });
});
