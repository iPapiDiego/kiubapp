import { describe, expect, test } from 'bun:test';
import { openPendingChat } from '../../src/scripts/notification-open';
import { permissionView } from '../../src/scripts/notification-status';

function run(jid: string | null, listedAfter: number) {
  let waits = 0;
  const opened: string[] = [];
  const done = openPendingChat({
    take: async () => jid,
    isListed: () => waits >= listedAfter,
    open: (value) => opened.push(value),
    wait: async () => {
      waits += 1;
    },
  });
  return done.then(() => ({ opened, waits }));
}

describe('clic en un aviso', () => {
  test('sin chat pendiente (o app bloqueada) no abre nada', async () => {
    expect(await run(null, 0)).toEqual({ opened: [], waits: 0 });
  });

  test('espera a que la lista vuelva y abre el chat una vez', async () => {
    expect(await run('chat@g.us', 3)).toEqual({ opened: ['chat@g.us'], waits: 3 });
  });

  test('la espera tiene tope', async () => {
    expect((await run('chat@g.us', Number.POSITIVE_INFINITY)).waits).toBe(25);
  });
});

describe('estado del permiso', () => {
  test('solo bloqueado ofrece Ajustes del Sistema', () => {
    expect(permissionView('denied').showSystemSettings).toBe(true);
    for (const state of ['granted', 'not-determined', 'unavailable', 'system'] as const) {
      expect(permissionView(state).showSystemSettings).toBe(false);
    }
  });

  test('la prueba exige permiso', () => {
    expect(permissionView('granted').canTest).toBe(true);
    expect(permissionView('system').canTest).toBe(true);
    expect(permissionView('denied').canTest).toBe(false);
    expect(permissionView('not-determined').canTest).toBe(false);
    expect(permissionView('unavailable').canTest).toBe(false);
  });
});
