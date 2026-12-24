import { describe, expect, test } from 'bun:test';
import { forwardDelay, MAX_SENDS, maxTargets, runForward } from '../../src/scripts/forward-logic';
import { extendedMenuGroups } from '../../src/scripts/message-menu-extra';
import type { Message } from '../../src/types/wa';

const many = (count: number, extra: Partial<Message> = {}): Message[] =>
  Array.from({ length: count }, (_, index) => ({ id: String(index), ...extra }) as Message);
const read = (path: string): Promise<string> => Bun.file(path).text();
const CONVERSATION = 'src/components/whatsapp/conversation/';

describe('reenvío masivo', () => {
  test('mensajes × chats nunca pasa de 30', () => {
    expect(MAX_SENDS).toBe(30);
    for (let count = 1; count <= 100; count += 1) {
      expect(count * maxTargets(many(count))).toBeLessThanOrEqual(30);
    }
    expect(maxTargets(many(6))).toBe(5);
    expect(maxTargets(many(7))).toBe(4);
    expect(maxTargets(many(31))).toBe(0);
    expect(maxTargets(many(31, { forwarded: 9 }))).toBe(0);
  });

  test('la pausa va de 400 a 900 ms', () => {
    expect([forwardDelay(0), forwardDelay(1)]).toEqual([400, 900]);
  });

  test('envía de uno en uno, con progreso, y cancelar corta los que faltan', async () => {
    const log: string[] = [];
    let cancelled = false;
    const done = await runForward([1, 2, 3, 4], {
      send: async (item) => { log.push(`send ${item}`); return true; },
      stopped: () => cancelled,
      pause: async () => { log.push('pause'); },
      progress: (count) => { log.push(`${count} de 4`); if (count === 2) cancelled = true; },
    });
    expect(done).toBe(2);
    expect(log).toEqual(['send 1', '1 de 4', 'pause', 'send 2', '2 de 4', 'pause']);
  });

  test('lo que no llega a salir no cuenta', async () => {
    const done = await runForward([1, 2], {
      send: async () => false, stopped: () => false, pause: async () => {}, progress: () => {},
    });
    expect(done).toBe(0);
  });

  test('se corta al perder la conexión y hay botón de cancelar', async () => {
    const source = await read('src/scripts/forward.svelte.ts');
    expect(source).toContain("'wa-state-change'");
    expect(source).toContain("halt = 'offline'");
    const layer = await read(`${CONVERSATION}MessageActionsLayer.svelte`);
    expect(layer).toContain('forwarding.cancel()');
  });
});

describe('consultas de grupo', () => {
  const message = {
    id: 'm', chat_jid: '1@g.us', from_me: false, kind: 'text', text: 'a', status: null,
    timestamp: 0, sender_jid: '2@s.whatsapp.net', media: null, reactions: [],
  } as unknown as Message;
  const ids = (canPin: boolean, pinReserved: boolean) => extendedMenuGroups(message, {
    readOnly: false, platform: 'macos', chat: { canPin, pinReserved, pinnedId: null, now: 10 },
  }).flatMap((group) => group.actions);

  test('al llegar el permiso, fijar se activa en su sitio sin mover nada', () => {
    const before = ids(false, true);
    const after = ids(true, true);
    expect(after.map((action) => action.id)).toEqual(before.map((action) => action.id));
    expect(before.find((action) => action.id === 'pin')?.disabled).toBe(true);
    expect(after.find((action) => action.id === 'pin')?.disabled).toBeUndefined();
    expect(ids(false, false).some((action) => action.id === 'pin')).toBe(false);
  });

  test('abrir un chat no consulta permisos; el menú y eliminar sí', async () => {
    expect(await read(`${CONVERSATION}MessageActionsLayer.svelte`)).not.toContain('loadPermissions');
    expect(await read(`${CONVERSATION}MessageMenu.svelte`)).toContain('loadPermissions');
    expect(await read(`${CONVERSATION}DeleteDialog.svelte`)).toContain('loadPermissions');
  });
});
