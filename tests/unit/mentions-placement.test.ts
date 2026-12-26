import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { mentionListPlacement } from '../../src/scripts/mentions-compose';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('colocación de la lista de menciones sobre el compositor', () => {
  test('se apoya encima del contenedor completo y no se sale a 900x600', () => {
    const viewport = { width: 900, height: 600 };
    const placement = mentionListPlacement({ left: 360, top: 360, width: 520 }, viewport);
    expect(placement.bottom).toBe(248);
    expect(placement.maxHeight).toBe(256);
    expect(placement.left).toBe(360);
    expect(placement.width).toBe(360);
    const top = viewport.height - placement.bottom - placement.maxHeight;
    expect(top).toBeGreaterThanOrEqual(8);

    const tight = mentionListPlacement({ left: 360, top: 180, width: 520 }, viewport);
    expect(tight.maxHeight).toBe(164);
    expect(viewport.height - tight.bottom - tight.maxHeight).toBe(8);

    const wide = mentionListPlacement({ left: 760, top: 300, width: 520 }, viewport);
    expect(wide.left + wide.width).toBeLessThanOrEqual(viewport.width - 8);
  });

  test('la lista se ancla al contenedor del compositor y se recoloca si cambia su contenido', () => {
    const list = read('src/components/whatsapp/conversation/MentionList.svelte');
    const composer = read('src/components/whatsapp/conversation/Composer.svelte');
    expect(composer).toContain('data-composer-root');
    expect(list).toContain('data-composer-root');
    expect(list).toContain('mentionListPlacement');
    expect(list).toContain('ResizeObserver');
    expect(list).toContain('MutationObserver');
    expect(list).toMatch(/\.observe\(anchor\)/);
    expect(list).toMatch(/\.observe\(anchor,/);
  });
});
