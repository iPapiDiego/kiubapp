import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const ui = 'src/components/whatsapp/';

describe('limpieza 1.0.0', () => {
  test('sin controles «Próximamente» que no hacen nada', () => {
    for (const file of [
      'calls/CallDetail.svelte', 'calls/CallsListPane.svelte', 'communities/CommunitiesList.svelte',
      'status/StatusListPane.svelte', 'profile/ProfileAside.svelte', 'settings/SettingsAppearance.astro',
    ]) {
      const source = read(ui + file);
      expect(source).not.toMatch(/pr[óo]ximamente/i);
      expect(source).not.toMatch(/\bsoon\b/);
      expect(source).not.toContain('Compartir enlace');
    }
  });

  test('el menú de la lista tiene un único resaltado', () => {
    const pane = read(ui + 'ChatListPane.svelte');
    expect(pane).toContain('use:menuPointerFocus');
    expect(pane).toContain('{MENU_ITEM_STATE}');
  });

  test('«Reintentar» llama al reintento vigente', () => {
    expect(read(ui + 'starred/StarredCard.svelte')).toContain('onclick={() => retryPhoto()}');
  });

  test('la versión no está escrita a mano en la interfaz', () => {
    expect(read(ui + 'settings/SettingsAbout.astro')).not.toMatch(/\d+\.\d+\.\d+/);
    expect(read('src/scripts/updater-settings.ts')).not.toMatch(/Versión \d/);
  });
});
