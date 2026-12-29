import { afterAll, describe, expect, test, mock } from 'bun:test';
import type { Message } from '../../src/types/wa';

type EventListener = (event: { payload: unknown }) => void;
const rawListeners = new Map<string, Set<EventListener>>();
mock.module('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: EventListener) => {
    let set = rawListeners.get(name);
    if (!set) { set = new Set(); rawListeners.set(name, set); }
    set.add(fn);
    return () => set.delete(fn);
  },
}));
const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible',
  hasFocus: () => true,
  querySelector: () => null,
});
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });

const {
  ConversationCache, applyCachedChatCleared, applyCachedDeletion, applyCachedEdit,
  applyCachedIncoming, startConversationCacheEvents,
} = await import('../../src/scripts/conversation-cache');
const eventsModule = process.env.V2_1D_EVENTS_MODULE;
const { startConversationEvents } = eventsModule
  ? await import(eventsModule)
  : await import('../../src/scripts/conversation-events');
const { applySilentIncoming } = await import('../../src/scripts/conversation-silent');

const JID = 'a';
function msg(id: string, timestamp: number, extra: Partial<Message> = {}): Message {
  return {
    id, chat_jid: JID, sender_jid: 'peer', sender_name: 'Peer', from_me: false, timestamp,
    kind: 'text', text: id, caption: null, media: null, quoted: null, reactions: [],
    status: null, edited: false, starred: false, ...extra,
  };
}
function emit(name: string, payload: unknown): void {
  for (const fn of [...(rawListeners.get(name) ?? [])]) fn({ payload });
}
const wait = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('filas silenciosas waiting y system con live=false', () => {
  test('el oyente activo las manda a upsertIncoming y el resto de live=false a applyEdit', async () => {
    const upserts: Message[] = [];
    const edits: Message[] = [];
    const stop = startConversationEvents(true, {
      activeChat: () => ({ jid: JID, name: 'A', kind: 'direct' }),
      upsertIncoming: (message: Message) => { upserts.push(message); },
      applyEdit: (message: Message) => { edits.push(message); },
      applyStatus: () => {}, removeMessage: () => {}, applyReaction: () => {},
      applyPinned: () => {}, applyPresence: () => {},
    });
    await wait();
    emit('wa://message-upsert', { message: msg('w1', 10, { kind: 'waiting', text: null }), live: false });
    emit('wa://message-upsert', { message: msg('s1', 11, { kind: 'system', text: 'Ana añadió a Luis' }), live: false });
    emit('wa://message-upsert', { message: msg('e1', 12, { edited: true }), live: false });
    expect(upserts.map((m) => m.id)).toEqual(['w1', 's1']);
    expect(edits.map((m) => m.id)).toEqual(['e1']);
    stop();
  });

  test('la copia en caché inserta en su sitio, sin huecos, borrados ni vaciados', async () => {
    const cache = new ConversationCache();
    cache.set(JID, {
      messages: [
        msg('m10', 10),
        msg('m30', 30, { kind: 'waiting', text: null }),
      ],
      nextBefore: 'antes',
    });
    const stop = startConversationCacheEvents(true, cache);
    await wait();
    // waiting nuevo entre m10 y m30.
    emit('wa://message-upsert', { message: msg('w20', 20, { kind: 'waiting', text: null }), live: false });
    // system nuevo al final.
    emit('wa://message-upsert', { message: msg('s40', 40, { kind: 'system', text: 'Aviso' }), live: false });
    // Más antiguo que la primera fila cargada: no deja hueco.
    emit('wa://message-upsert', { message: msg('w5', 5, { kind: 'waiting', text: null }), live: false });
    // Un texto histórico que no existe sigue sin insertarse.
    emit('wa://message-upsert', { message: msg('t25', 25), live: false });
    expect(cache.get(JID)?.messages.map((m) => m.id)).toEqual(['m10', 'w20', 'm30', 's40']);

    // Una fila eliminada no reaparece por un upsert silencioso posterior.
    emit('wa://message-deleted', { chat_jid: JID, id: 'w20', removed: true });
    emit('wa://message-upsert', { message: msg('w20', 20, { kind: 'waiting', text: null }), live: false });
    expect(cache.get(JID)?.messages.some((m) => m.id === 'w20')).toBe(false);

    // El real que sustituye a la espera conserva su sitio y su fecha.
    emit('wa://message-upsert', { message: msg('m30', 99, { kind: 'text', text: 'real' }), live: true });
    const replaced = cache.get(JID)?.messages.find((m) => m.id === 'm30');
    expect(replaced?.kind).toBe('text');
    expect(replaced?.timestamp).toBe(30);

    // Lo vaciado no vuelve con un upsert silencioso.
    emit('wa://chat-cleared', { chat_jid: JID, before: 20 });
    emit('wa://message-upsert', { message: msg('w20', 20, { kind: 'waiting', text: null }), live: false });
    expect(cache.get(JID)?.messages.some((m) => m.id === 'w20')).toBe(false);
    stop();
  });

  test('llamadas directas a la caché respetan primera fila, borrado y sustitución', () => {
    const cache = new ConversationCache();
    cache.set(JID, { messages: [msg('m10', 10), msg('m20', 20, { kind: 'waiting', text: null })], nextBefore: null });
    applyCachedEdit(cache, msg('w15', 15, { kind: 'waiting', text: null }));
    applyCachedEdit(cache, msg('w5', 5, { kind: 'waiting', text: null }));
    applyCachedEdit(cache, msg('t16', 16));
    expect(cache.get(JID)?.messages.map((m) => m.id)).toEqual(['m10', 'w15', 'm20']);
    applyCachedDeletion(cache, JID, 'w15', true);
    applyCachedEdit(cache, msg('w15', 15, { kind: 'waiting', text: null }));
    expect(cache.get(JID)?.messages.some((m) => m.id === 'w15')).toBe(false);
    applyCachedIncoming(cache, msg('m20', 50, { kind: 'text', text: 'real' }));
    const replaced = cache.get(JID)?.messages.find((m) => m.id === 'm20');
    expect(replaced).toMatchObject({ kind: 'text', timestamp: 20 });
    applyCachedChatCleared(cache, { chat_jid: JID, before: 15 });
    applyCachedEdit(cache, msg('w15', 15, { kind: 'waiting', text: null }));
    expect(cache.get(JID)?.messages.some((m) => m.id === 'w15')).toBe(false);
  });

  test('applySilentIncoming respeta histórico, borrados y vaciado sin tocar el resto', () => {
    const cache = new ConversationCache();
    let messages: Message[] = [msg('m10', 10)];
    const host = {
      historical: false,
      cache,
      apply(change: (list: Message[]) => Message[]) { messages = change(messages); },
    };
    cache.markRemoved(JID, 'borrada');
    cache.markCleared(JID, 10);
    applySilentIncoming(host, msg('m20', 20, { kind: 'waiting', text: null }));
    applySilentIncoming(host, msg('borrada', 20, { kind: 'waiting', text: null }));
    applySilentIncoming(host, msg('m10', 10, { kind: 'system', text: 'Aviso' }));
    expect(messages.map((m) => m.id)).toEqual(['m10', 'm20']);
    host.historical = true;
    applySilentIncoming(host, msg('m30', 30, { kind: 'system', text: 'Aviso' }));
    expect(messages.map((m) => m.id)).toEqual(['m10', 'm20']);
  });
});

afterAll(() => {
  console.log('v2-1d silent cases passed');
});
