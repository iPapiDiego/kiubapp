import { expect, test } from 'bun:test';

const read = (path: string): Promise<string> => Bun.file(new URL('../../' + path, import.meta.url)).text();

test.each([
  'src-tauri/src/services/notification_delivery.rs',
  'src-tauri/src/platform/linux_notifications.rs',
])('%s usa el nombre elegido, no «WhatsApp»', async (path) => {
  expect(await read(path)).not.toContain('"WhatsApp"');
});

test('el aviso de actualización y la sección de ajustes no llaman WhatsApp a la app', async () => {
  expect(await read('src-tauri/src/services/notifications.rs')).not.toContain('Reinicia WhatsApp');
  expect(await read('src/scripts/sections.ts')).not.toContain('Ajustes de WhatsApp');
});

test.each(['CLAUDE.md', 'AGENTS.md'])('%s no publica rutas locales', async (path) => {
  expect(await read(path)).not.toMatch(/\/(Users|home)\/[a-z]/);
});
