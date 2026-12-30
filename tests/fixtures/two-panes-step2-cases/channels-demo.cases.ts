import { describe, expect, test } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { compileComponent, settle } from '../svelte-script-harness';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const CLIENT = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
const CHATS_LOGIC = pathToFileURL(resolve(ROOT, 'src/scripts/chats-logic.ts')).href;
const dataUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;

const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible', hasFocus: () => true,
  querySelector: () => null,
});
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });
Object.assign(globalThis, {
  requestAnimationFrame: (callback: (time: number) => void) => { callback(0); return 0; },
});

const storeJs = compileModule(new Bun.Transpiler({ loader: 'ts' }).transformSync(`
  let state = $state({ channelChats: [], channelsLoaded: true, channelsUnreadTotal: 0 });
  const store = {
    get channelChats() { return state.channelChats; },
    get channelsLoaded() { return state.channelsLoaded; },
    get channelsUnreadTotal() { return state.channelsUnreadTotal; },
    start() { return () => {}; },
  };
  export function getChatsStore() { return store; }
  export function setListStore(next) { state = { ...state, ...next }; }
`), { filename: 'channel-store.svelte.js', generate: 'client' }).js.code
  .replace(/(['"])svelte\/internal\/client\1/g, JSON.stringify(CLIENT));
const storeUrl = dataUrl(storeJs);
const store = await import(storeUrl) as { setListStore(next: Record<string, unknown>): void };
const COMPONENT = dataUrl('export default function Component() {}');

const bus = await import('../../../src/scripts/conversation-bus.ts');
const channel = (jid: string, name = jid) => ({
  jid, name, kind: 'channel', last: null, unread: 0, pinned: false, archived: false,
  muted: false, favorite: false,
});
const direct = (jid: string) => ({ jid, name: jid, kind: 'direct' as const });

describe('3e-2 · punto 8: Canales en demo con un panel mantiene su comportamiento', () => {
  test('al entrar en Canales abre el primer canal aunque hubiera otro chat abierto', async () => {
    bus.resetConversationPanels(false);
    bus.activatePanel('left');
    bus.selectConversation(direct('otro'));
    store.setListStore({ channelChats: [], channelsLoaded: false, channelsUnreadTotal: 0 });
    const mount = await compileComponent<Record<string, never>>(
      'src/components/whatsapp/channels/ChannelsPane.svelte',
      `({ get activeJid() { return activeJid; } })`,
      {
        '../../../scripts/smooth-wheel': dataUrl('export function smoothWheel() {}'),
        '../../../scripts/rail-totals': dataUrl('export function publishRailTotal() {}'),
        '../../../scripts/background-saver': dataUrl('export function startVisibleClock() { return () => {}; }'),
        '../../../lib/platform': dataUrl('export const isTauriRuntime = () => false;'),
        '../../../scripts/chats-logic': dataUrl(`
          export { observeVirtualViewport } from '${CHATS_LOGIC}';
          export const CHAT_OVERSCAN = 5;
          export const computeVirtualWindow = ({ count, rowHeight }) => ({ start: 0, end: count, totalHeight: count * rowHeight, offsetTop: 0 });
          export const formatUnread = (n) => String(n);
          export const matchesSearch = () => true;
          export const sortChats = (chats) => chats;`),
        '../../../scripts/text-scale': dataUrl(`
          export const chatRowHeight = () => 64; export const currentTextScale = () => 'normal';
          export const subscribeTextScale = () => () => {};`),
        '../../../scripts/chats-store.svelte': storeUrl,
        '../ChatRow.svelte': COMPONENT,
        '../../ui/Icon.svelte': COMPONENT,
        '../../../scripts/list-motion': dataUrl('export function pillGlide() {} export function rowMotion() {}'),
      },
    );
    const mounted = mount({});
    await settle();
    windowTarget.dispatchEvent(new CustomEvent('shell-view-changed', { detail: { section: 'channels', panel: 'whatsapp' } }));
    await settle();
    store.setListStore({ channelChats: [channel('c1@newsletter'), channel('c2@newsletter')], channelsLoaded: true });
    await settle();
    expect(bus.currentConversation()?.jid).toBe('c1@newsletter');
    expect((mounted.read() as { activeJid: string | null }).activeJid).toBe('c1@newsletter');
    // Punto 2: si cambia el nombre del canal abierto, se actualiza su panel.
    store.setListStore({ channelChats: [channel('c1@newsletter', 'Canal nuevo'), channel('c2@newsletter')] });
    await settle();
    expect(bus.currentConversation()).toMatchObject({ jid: 'c1@newsletter', name: 'Canal nuevo', kind: 'channel' });
    // Si el canal abierto desaparece en demo, pasa al primero que quede (como antes).
    store.setListStore({ channelChats: [channel('c2@newsletter')] });
    await settle();
    expect(bus.currentConversation()?.jid).toBe('c2@newsletter');
    mounted.stop();
  });
});
