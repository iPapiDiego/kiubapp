import { describe, expect, test } from 'bun:test';
import { demoGroupMessages } from '../../src/scripts/demo-group';
import { createInfoCache } from '../../src/scripts/info-cache';
import { createMentionResolver, mentionText, splitMentions } from '../../src/scripts/mentions-logic';
import { createdLine, filterMembers, findMember, roleLabel, visibleRange } from '../../src/scripts/people-logic';
import type { GroupDetails, MentionPerson } from '../../src/types/people';

const ana: MentionPerson = { id: '34611000001', jid: '34611000001@s.whatsapp.net', name: 'Ana Torres' };
const known = (id: string): MentionPerson | null => (id === ana.id ? ana : null);

const group: GroupDetails = {
  description: '', admins_only_send: false, admins_only_edit: false,
  participants: [
    { jid: '34611000001@s.whatsapp.net', alias: '9000@lid', name: 'Álvaro', phone: '+34 611 00 00 01', role: 'admin' },
    { jid: '9001@lid', name: '', role: 'member' },
  ],
};

describe('menciones', () => {
  test('muestran el nombre sin cambiar el resto ni las direcciones', () => {
    expect(mentionText('hola @34611000001, ¿vienes?', known)).toBe('hola @Ana Torres, ¿vienes?');
    expect(mentionText('a@34611000001.com y @55555555', known)).toBe('a@34611000001.com y @55555555');
    expect(splitMentions('@34611000001', known)).toEqual([{ text: '@Ana Torres', person: ana }]);
    expect(mentionText('@34611000001', () => ({ ...ana, me: true }))).toBe('@Tú');
  });

  test('pide cada número una vez y soltar descarta la respuesta tardía', async () => {
    const calls: string[][] = [];
    let answer: (people: MentionPerson[]) => void = () => {};
    const map = new Map<string, MentionPerson | null>();
    const runs: (() => void)[] = [];
    const resolver = createMentionResolver(
      (ids) => { calls.push(ids); return new Promise((resolve) => { answer = resolve; }); },
      map,
      (run) => runs.push(run),
    );
    expect(resolver.lookup(ana.id)).toBeNull();
    resolver.lookup(ana.id);
    runs.shift()!();
    resolver.lookup(ana.id);
    expect(calls).toEqual([[ana.id]]);
    resolver.release();
    answer([ana]);
    await Bun.sleep(0);
    expect(map.size).toBe(0);
  });
});

describe('menciones en ahorro', () => {
  test('no se piden hasta volver', () => {
    const calls: string[][] = [];
    const resolver = createMentionResolver(
      async (ids) => { calls.push(ids); return []; },
      new Map(),
      (run) => run(),
    );
    resolver.pause();
    resolver.release();
    resolver.lookup(ana.id);
    expect(calls).toEqual([]);
    resolver.resume();
    expect(calls).toEqual([[ana.id]]);
  });
});

describe('caché de información', () => {
  test('una petición por clave, caduca e invalida', async () => {
    let now = 0;
    let loads = 0;
    const cache = createInfoCache(async (key) => `${key}-${++loads}`, { ttlMs: 10, now: () => now });
    const [a, b] = await Promise.all([cache.get('g'), cache.get('g')]);
    expect([a, b, loads]).toEqual(['g-1', 'g-1', 1]);
    now = 11;
    expect(await cache.get('g')).toBe('g-2');
    cache.invalidate('g');
    expect(await cache.get('g')).toBe('g-3');
    cache.release();
    expect(cache.size).toBe(0);
  });

  test('un fallo no se recuerda y el tamaño tiene tope', async () => {
    let fail = true;
    const cache = createInfoCache(async (key) => { if (fail) throw new Error('x'); return key; }, { limit: 2 });
    await expect(cache.get('a')).rejects.toThrow();
    fail = false;
    expect(await cache.get('a')).toBe('a');
    await cache.get('b');
    await cache.get('c');
    expect(cache.size).toBe(2);
  });
});

describe('miembros', () => {
  test('busca sin acentos o por número y une LID con teléfono', () => {
    expect(filterMembers(group.participants, 'alvaro')).toHaveLength(1);
    expect(filterMembers(group.participants, '611 00')).toHaveLength(1);
    expect(filterMembers(group.participants, 'sin nombre')).toHaveLength(1);
    const member = findMember(group, ['9000@lid']);
    expect(member?.name).toBe('Álvaro');
    expect(roleLabel(group, member)).toBe('Administrador');
    expect(createdLine(group)).toBeNull();
  });

  test('con 1.000 personas solo se pintan las filas visibles', () => {
    const range = visibleRange(52 * 500, 416, 52, 1000);
    expect(range.end - range.start).toBeLessThanOrEqual(16);
    expect(visibleRange(99_999, 416, 52, 3)).toEqual({ start: 3, end: 3 });
  });

  test('la demo tiene una mención y una cita con autor', () => {
    const messages = demoGroupMessages();
    expect(messages.some((m) => m.text?.includes('@34611000001'))).toBe(true);
    expect(messages.some((m) => m.quoted?.sender_jid)).toBe(true);
  });
});
