import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('subtítulos de categorías de Ajustes', () => {
  test('Privacidad describe el PIN y el bloqueo automático reales', () => {
    const list = read('src/components/whatsapp/settings/SettingsCategoryList.astro');
    const privacy = read('src/components/whatsapp/settings/SettingsPrivacy.astro');
    expect(list).toContain("hint: 'PIN y bloqueo automático'");
    expect(list).not.toContain('Bloqueo, última vez');
    expect(privacy).toContain('Proteger con PIN');
    expect(privacy).toContain('Bloquear por inactividad');
  });

  test('Almacenamiento describe la caché y los datos locales reales', () => {
    const list = read('src/components/whatsapp/settings/SettingsCategoryList.astro');
    const storage = read('src/components/whatsapp/settings/SettingsStorage.astro');
    expect(list).toContain("hint: 'Caché y datos locales'");
    expect(list).not.toContain('Descarga automática HD');
    expect(storage).toContain('Limpiar caché');
    expect(storage).toContain('Cerrar sesión y borrar datos');
  });
});

describe('tarjetas de detalle de llamada en 900×600', () => {
  test('las acciones se envuelven alineadas a la derecha con separación compacta', () => {
    const detail = read('src/components/whatsapp/calls/CallDetail.svelte');
    expect(detail).toContain(
      'flex flex-wrap items-center justify-between gap-gutter-sm rounded-2xl',
    );
    expect(detail).toContain('p-gutter-md lg:p-gutter-lg');
    expect(
      detail.match(
        /ml-auto flex shrink-0 flex-wrap items-center justify-end gap-gutter-sm/g,
      ),
    ).toHaveLength(2);
  });
});
