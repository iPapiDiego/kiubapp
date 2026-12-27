/** información local-first de chat y persona con runtime nativo simulado. */
import { afterEach, describe, expect, test } from 'bun:test';
import { compileComponent, settle } from '../svelte-script-harness';
import { invokeOverrides, overrideInvoke } from '../two-panes-ui/mount';

const DUMMY = 'data:text/javascript,export default function Dummy(){}';
const infoPanel = await compileComponent<{ chat: any }>(
  'src/components/whatsapp/info/ChatInfoPanel.svelte',
  `({
    get info() { return info; }, get failed() { return failed; },
    get networkFailed() { return networkFailed; }, get counts() { return counts; },
    get photo() { return photo; }, get largePhoto() { return largePhoto; },
    retry,
  })`,
  {
    './InfoActions.svelte': DUMMY, './InfoMedia.svelte': DUMMY, './InfoRows.svelte': DUMMY,
    './CommonGroups.svelte': DUMMY, './GroupSections.svelte': DUMMY, './InfoFiles.svelte': DUMMY,
    './MemberList.svelte': DUMMY, './PersonCard.svelte': DUMMY, '../../ui/Icon.svelte': DUMMY,
  },
);
const personCard = await compileComponent<{ target: any }>(
  'src/components/whatsapp/info/PersonCard.svelte',
  `({
    get info() { return info; }, get failed() { return failed; },
    get networkFailed() { return networkFailed; }, get group() { return group; },
    get photo() { return photo; }, get large() { return large; },
    retry,
  })`,
  {
    './CommonGroups.svelte': DUMMY, './SenderMessages.svelte': DUMMY, '../../ui/Icon.svelte': DUMMY,
  },
);
const { chatInfoCache, personCache } = await import('../../../src/scripts/people-data');
const { clearChatAvatars } = await import('../../../src/scripts/chat-avatar');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}
const stops: Array<{ stop(): void }> = [];

function groupChat(jid: string) {
  return {
    jid, name: 'Grupo ' + jid, kind: 'group' as const, last: null, unread: 0, pinned: false,
    archived: false, muted: false, favorite: false,
  };
}
function localGroup(jid: string) {
  return {
    jid, name: 'Grupo ' + jid, kind: 'group' as const, phone_formatted: null, about: null,
    member_count: null, media_count: 3, starred_count: 1, partial: true as const,
  };
}
function fullGroup(jid: string) {
  const participants = [1, 2, 3, 4].map((n) => ({
    jid: `p${n}@s.whatsapp.net`, name: `Persona ${n}`, role: 'member' as const,
  }));
  return {
    jid, name: 'Grupo ' + jid, kind: 'group' as const, phone_formatted: null, about: 'Descripción completa',
    member_count: 4, media_count: 3, starred_count: 1,
    group: { description: 'Descripción completa', admins_only_send: false, admins_only_edit: false, participants },
    common_groups: [],
  };
}
function localPerson(jid: string, name = 'Ana Prueba') {
  return {
    jid, name, phone: '+34 600 000 001', about: null, common_groups: [], partial: true as const,
  };
}
function fullPerson(jid: string, name = 'Ana Prueba') {
  return { jid, name, phone: '+34 600 000 001', about: 'Información completa', common_groups: [] };
}

afterEach(() => {
  stops.splice(0).forEach((view) => view.stop());
  invokeOverrides.clear();
  chatInfoCache.release();
  personCache.release();
  clearChatAvatars();
});

describe('ChatInfoPanel local primero y completa detrás', () => {
  test('grupo: una petición local y una completa por apertura; parcial no es definitivo', async () => {
    const jid = 'g1@g.us';
    const calls: Array<{ jid: string; localOnly?: unknown }> = [];
    const local = deferred<any>();
    const full = deferred<any>();
    overrideInvoke('wa_chat_info', (args) => {
      calls.push({ jid: args.chatJid, localOnly: args.localOnly });
      return args.localOnly ? local.promise : full.promise;
    });
    overrideInvoke('wa_gallery_list', () => ({ items: [], next_before: null }));
    overrideInvoke('wa_starred_list', () => ({ items: [], next_before: null }));
    const view = infoPanel({ chat: groupChat(jid) });
    stops.push(view);
    await settle();
    expect(calls).toEqual([{ jid, localOnly: true }]);
    expect((view.read() as any).info).toBeNull();
    local.resolve(localGroup(jid));
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]).toEqual({ jid, localOnly: undefined });
    expect((view.read() as any).info).toMatchObject({ jid, partial: true, member_count: null, about: null });
    expect((view.read() as any).failed).toBe(false);
    expect((view.read() as any).networkFailed).toBe(false);
    full.resolve(fullGroup(jid));
    await settle();
    expect((view.read() as any).info).toMatchObject({ jid, member_count: 4, about: 'Descripción completa' });
    expect((view.read() as any).info.partial).toBeUndefined();
    expect((view.read() as any).networkFailed).toBe(false);
    expect(calls).toHaveLength(2);
  });

  test('si falla la red se queda lo local, aviso pequeño y Reintentar solo repite la completa', async () => {
    const jid = 'g2@g.us';
    const calls: Array<{ localOnly?: unknown }> = [];
    const local = deferred<any>();
    const full1 = deferred<any>();
    const full2 = deferred<any>();
    let fullCount = 0;
    overrideInvoke('wa_chat_info', (args) => {
      calls.push({ localOnly: args.localOnly });
      if (args.localOnly) return local.promise;
      fullCount += 1;
      return fullCount === 1 ? full1.promise : full2.promise;
    });
    overrideInvoke('wa_gallery_list', () => ({ items: [], next_before: null }));
    overrideInvoke('wa_starred_list', () => ({ items: [], next_before: null }));
    const view = infoPanel({ chat: groupChat(jid) });
    stops.push(view);
    await settle();
    local.resolve(localGroup(jid));
    await settle();
    full1.reject(new Error('sin conexión'));
    await settle();
    expect((view.read() as any).info).toMatchObject({ jid, partial: true, name: 'Grupo ' + jid, media_count: 3 });
    expect((view.read() as any).failed).toBe(false);
    expect((view.read() as any).networkFailed).toBe(true);
    expect(chatInfoCache.peek(jid)).toMatchObject({ jid, partial: true });
    (view.read() as any).retry();
    await settle();
    expect(calls.filter((call) => call.localOnly === true)).toHaveLength(1);
    expect(fullCount).toBe(2);
    full2.resolve(fullGroup(jid));
    await settle();
    expect((view.read() as any).info.member_count).toBe(4);
    expect((view.read() as any).networkFailed).toBe(false);
  });

  test('una respuesta completa con partial:true sigue siendo incompleta y ofrece Reintentar', async () => {
    const jid = 'g3@g.us';
    const local = deferred<any>();
    const full = deferred<any>();
    overrideInvoke('wa_chat_info', (args) => (args.localOnly ? local.promise : full.promise));
    overrideInvoke('wa_gallery_list', () => ({ items: [], next_before: null }));
    overrideInvoke('wa_starred_list', () => ({ items: [], next_before: null }));
    const view = infoPanel({ chat: groupChat(jid) });
    stops.push(view);
    await settle();
    local.resolve(localGroup(jid));
    await settle();
    full.resolve({ ...localGroup(jid), partial: true });
    await settle();
    expect((view.read() as any).info.partial).toBe(true);
    expect((view.read() as any).networkFailed).toBe(true);
    expect((view.read() as any).failed).toBe(false);
  });

  test('al reabrir se ve lo último y se refresca; una local tardía no pisa la completa', async () => {
    const jid = 'g4@g.us';
    const firstLocal = deferred<any>();
    const firstFull = deferred<any>();
    overrideInvoke('wa_chat_info', (args) => (args.localOnly ? firstLocal.promise : firstFull.promise));
    overrideInvoke('wa_gallery_list', () => ({ items: [], next_before: null }));
    overrideInvoke('wa_starred_list', () => ({ items: [], next_before: null }));
    const one = infoPanel({ chat: groupChat(jid) });
    stops.push(one);
    await settle();
    firstLocal.resolve(localGroup(jid));
    await settle();
    firstFull.resolve(fullGroup(jid));
    await settle();
    expect((one.read() as any).info.member_count).toBe(4);
    one.stop();

    const calls: Array<{ localOnly?: unknown }> = [];
    const secondLocal = deferred<any>();
    const secondFull = deferred<any>();
    overrideInvoke('wa_chat_info', (args) => {
      calls.push({ localOnly: args.localOnly });
      return args.localOnly ? secondLocal.promise : secondFull.promise;
    });
    const two = infoPanel({ chat: groupChat(jid) });
    stops.push(two);
    await settle();
    // Antes de que resuelvan las nuevas peticiones ya se ve la última completa cacheada.
    expect((two.read() as any).info).toMatchObject({ jid, member_count: 4, about: 'Descripción completa' });
    expect(calls).toEqual([{ localOnly: true }]);
    secondLocal.resolve(localGroup(jid));
    await settle();
    expect(calls).toHaveLength(2);
    expect((two.read() as any).info).toMatchObject({ jid, member_count: 4, about: 'Descripción completa' });
    expect((two.read() as any).info.partial).toBeUndefined();
    secondFull.resolve({ ...fullGroup(jid), about: 'Descripción nueva', member_count: 5 });
    await settle();
    expect((two.read() as any).info).toMatchObject({ about: 'Descripción nueva', member_count: 5 });
    expect(calls).toHaveLength(2);
  });

  test('respuestas tardías de otro chat no pisan el chat actual; fallo local es un solo intento', async () => {
    const jidA = 'g5@g.us';
    const jidB = 'g6@g.us';
    const aLocal = deferred<any>();
    const aFull = deferred<any>();
    const bLocal = deferred<any>();
    const bFull = deferred<any>();
    overrideInvoke('wa_chat_info', (args) => {
      if (args.chatJid === jidA) return args.localOnly ? aLocal.promise : aFull.promise;
      return args.localOnly ? bLocal.promise : bFull.promise;
    });
    overrideInvoke('wa_gallery_list', () => ({ items: [], next_before: null }));
    overrideInvoke('wa_starred_list', () => ({ items: [], next_before: null }));
    const view = infoPanel({ chat: groupChat(jidA) });
    stops.push(view);
    await settle();
    view.set({ chat: groupChat(jidB) });
    await settle();
    aLocal.resolve(localGroup(jidA));
    aFull.resolve(fullGroup(jidA));
    await settle();
    expect((view.read() as any).info?.jid).not.toBe(jidA);
    bLocal.resolve(localGroup(jidB));
    await settle();
    expect((view.read() as any).info).toMatchObject({ jid: jidB, partial: true });
    bFull.resolve(fullGroup(jidB));
    await settle();
    expect((view.read() as any).info).toMatchObject({ jid: jidB, member_count: 4 });

    // Si fallan local y completa se muestra el error; la local no corta la completa.
    const jidFail = 'g7@g.us';
    const failCalls: Array<{ localOnly?: unknown }> = [];
    overrideInvoke('wa_chat_info', (args) => {
      failCalls.push({ localOnly: args.localOnly });
      return Promise.reject(new Error('sin conexión'));
    });
    const failedView = infoPanel({ chat: groupChat(jidFail) });
    stops.push(failedView);
    await settle();
    expect(failCalls).toEqual([{ localOnly: true }, { localOnly: undefined }]);
    expect((failedView.read() as any).failed).toBe(true);
    expect((failedView.read() as any).info).toBeNull();
  });

  test('si falla solo la local se pide igual la completa y se muestra sin error', async () => {
    const jid = 'g8@g.us';
    const calls: Array<{ localOnly?: unknown }> = [];
    overrideInvoke('wa_chat_info', (args) => {
      calls.push({ localOnly: args.localOnly });
      if (args.localOnly) return Promise.reject(new Error('local caída'));
      return Promise.resolve(fullGroup(jid));
    });
    overrideInvoke('wa_gallery_list', () => ({ items: [], next_before: null }));
    overrideInvoke('wa_starred_list', () => ({ items: [], next_before: null }));
    const view = infoPanel({ chat: groupChat(jid) });
    stops.push(view);
    await settle();
    expect(calls).toEqual([{ localOnly: true }, { localOnly: undefined }]);
    expect((view.read() as any).info).toMatchObject({ jid, member_count: 4, about: 'Descripción completa' });
    expect((view.read() as any).info.partial).toBeUndefined();
    expect((view.read() as any).failed).toBe(false);
    expect((view.read() as any).networkFailed).toBe(false);
  });

  test('tras release() una respuesta tardía no repuebla la caché ni toca el panel', async () => {
    const jid = 'g9@g.us';
    const local = deferred<any>();
    const full = deferred<any>();
    const calls: Array<{ localOnly?: unknown }> = [];
    overrideInvoke('wa_chat_info', (args) => {
      calls.push({ localOnly: args.localOnly });
      return args.localOnly ? local.promise : full.promise;
    });
    overrideInvoke('wa_gallery_list', () => ({ items: [], next_before: null }));
    overrideInvoke('wa_starred_list', () => ({ items: [], next_before: null }));
    const view = infoPanel({ chat: groupChat(jid) });
    stops.push(view);
    await settle();
    local.resolve(localGroup(jid));
    await settle();
    expect(calls).toHaveLength(2);
    expect((view.read() as any).info).toMatchObject({ jid, partial: true });
    chatInfoCache.release();
    await settle();
    expect((view.read() as any).info).toBeNull();
    // Llega tarde la completa después de soltar: no se guarda ni se pinta.
    full.resolve(fullGroup(jid));
    await settle();
    expect(chatInfoCache.peek(jid)).toBeUndefined();
    expect((view.read() as any).info).toBeNull();

    // Llega tarde la local después de soltar: tampoco se guarda ni pide la completa.
    const jid2 = 'g10@g.us';
    const local2 = deferred<any>();
    let full2Calls = 0;
    overrideInvoke('wa_chat_info', (args) => {
      if (args.localOnly) return local2.promise;
      full2Calls += 1;
      return Promise.resolve(fullGroup(jid2));
    });
    const second = infoPanel({ chat: groupChat(jid2) });
    stops.push(second);
    await settle();
    chatInfoCache.release();
    await settle();
    local2.resolve(localGroup(jid2));
    await settle();
    expect(chatInfoCache.peek(jid2)).toBeUndefined();
    expect((second.read() as any).info).toBeNull();
    expect(full2Calls).toBe(0);
  });
});

describe('PersonCard local primero y completa detrás', () => {
  test('persona: local parcial, completa, fallo de red con aviso y reintento; reabrir refresca', async () => {
    const jid = 'p1@s.whatsapp.net';
    const calls: Array<{ localOnly?: unknown }> = [];
    const local = deferred<any>();
    const full = deferred<any>();
    overrideInvoke('wa_person_info', (args) => {
      calls.push({ localOnly: args.localOnly });
      return args.localOnly ? local.promise : full.promise;
    });
    const view = personCard({ target: { jid, name: 'Ana', chatJid: 'direct@s.whatsapp.net' } });
    stops.push(view);
    await settle();
    expect(calls).toEqual([{ localOnly: true }]);
    local.resolve(localPerson(jid));
    await settle();
    expect(calls).toHaveLength(2);
    expect((view.read() as any).info).toMatchObject({ jid, partial: true, about: null, phone: '+34 600 000 001' });
    expect((view.read() as any).failed).toBe(false);
    full.reject(new Error('sin red'));
    await settle();
    expect((view.read() as any).info).toMatchObject({ jid, partial: true, name: 'Ana Prueba' });
    expect((view.read() as any).networkFailed).toBe(true);
    expect((view.read() as any).failed).toBe(false);
    const retryFull = deferred<any>();
    overrideInvoke('wa_person_info', (args) => {
      calls.push({ localOnly: args.localOnly });
      return args.localOnly ? Promise.resolve(localPerson(jid)) : retryFull.promise;
    });
    (view.read() as any).retry();
    await settle();
    expect(calls.filter((call) => call.localOnly === true)).toHaveLength(1);
    retryFull.resolve(fullPerson(jid));
    await settle();
    expect((view.read() as any).info).toMatchObject({ jid, about: 'Información completa' });
    expect((view.read() as any).info.partial).toBeUndefined();
    expect((view.read() as any).networkFailed).toBe(false);
    view.stop();

    // Reabrir enseña lo último y pide local+completa una vez cada una.
    const reopen: Array<{ localOnly?: unknown }> = [];
    const local2 = deferred<any>();
    const full2 = deferred<any>();
    overrideInvoke('wa_person_info', (args) => {
      reopen.push({ localOnly: args.localOnly });
      return args.localOnly ? local2.promise : full2.promise;
    });
    const second = personCard({ target: { jid, name: 'Ana', chatJid: 'direct@s.whatsapp.net' } });
    stops.push(second);
    await settle();
    expect((second.read() as any).info).toMatchObject({ jid, about: 'Información completa' });
    expect(reopen).toEqual([{ localOnly: true }]);
    local2.resolve(localPerson(jid));
    await settle();
    expect(reopen).toHaveLength(2);
    expect((second.read() as any).info).toMatchObject({ jid, about: 'Información completa' });
    full2.resolve({ ...fullPerson(jid), about: 'Información renovada' });
    await settle();
    expect((second.read() as any).info).toMatchObject({ about: 'Información renovada' });
  });

  test('persona: si falla la local se pide la completa y solo falla si fallan las dos', async () => {
    const jid = 'p3@s.whatsapp.net';
    const calls: Array<{ localOnly?: unknown }> = [];
    overrideInvoke('wa_person_info', (args) => {
      calls.push({ localOnly: args.localOnly });
      if (args.localOnly) return Promise.reject(new Error('local'));
      return Promise.resolve(fullPerson(jid));
    });
    const view = personCard({ target: { jid, name: 'Ana', chatJid: 'direct@s.whatsapp.net' } });
    stops.push(view);
    await settle();
    expect(calls).toEqual([{ localOnly: true }, { localOnly: undefined }]);
    expect((view.read() as any).info).toMatchObject({ jid, about: 'Información completa' });
    expect((view.read() as any).failed).toBe(false);
    expect((view.read() as any).networkFailed).toBe(false);
  });

  test('una local tardía no pisa la completa de persona', async () => {
    const jid = 'p2@s.whatsapp.net';
    const local = deferred<any>();
    const full = deferred<any>();
    overrideInvoke('wa_person_info', (args) => (args.localOnly ? local.promise : full.promise));
    personCache.set(jid, fullPerson(jid)); // última completa en memoria
    const view = personCard({ target: { jid, name: 'Ana', chatJid: 'direct@s.whatsapp.net' } });
    stops.push(view);
    await settle();
    expect((view.read() as any).info).toMatchObject({ about: 'Información completa' });
    local.resolve(localPerson(jid));
    await settle();
    expect((view.read() as any).info).toMatchObject({ about: 'Información completa' });
    full.resolve(fullPerson(jid));
    await settle();
    expect((view.read() as any).info.partial).toBeUndefined();
  });
});
