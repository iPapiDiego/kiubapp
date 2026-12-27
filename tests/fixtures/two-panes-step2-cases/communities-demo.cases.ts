import { describe, expect, test } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { compileComponent, settle } from '../svelte-script-harness';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const CLIENT = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
const dataUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;

const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible', hasFocus: () => true,
  querySelector: () => null,
});
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });

const storeJs = compileModule(new Bun.Transpiler({ loader: 'ts' }).transformSync(`
  let state = $state({ activeChats: [], channelChats: [], communityChats: [], archivedChats: [], communitiesUnreadTotal: 0 });
  const store = {
    get activeChats() { return state.activeChats; },
    get channelChats() { return state.channelChats; },
    get communityChats() { return state.communityChats; },
    get archivedChats() { return state.archivedChats; },
    get communitiesUnreadTotal() { return state.communitiesUnreadTotal; },
    start() { return () => {}; },
  };
  export function getChatsStore() { return store; }
  export function setListStore(next) { state = { ...state, ...next }; }
`), { filename: 'community-store.svelte.js', generate: 'client' }).js.code
  .replace(/(['"])svelte\/internal\/client\1/g, JSON.stringify(CLIENT));
const storeUrl = dataUrl(storeJs);
const store = await import(storeUrl) as { setListStore(next: Record<string, unknown>): void };
const COMPONENT = dataUrl('export default function Component() {}');

const bus = await import('../../../src/scripts/conversation-bus.ts');
const direct = (jid: string) => ({ jid, name: jid, kind: 'direct' as const });
const community = {
  jid: '10@g.us', name: 'Comunidad', avatar_available: false, member_count: 1,
  groups: [
    { jid: '11@g.us', name: 'Grupo', last: null, is_announcement: false },
    { jid: '12@g.us', name: 'Otro', last: null, is_announcement: false },
  ],
};

describe('3e-2 · punto 8: Comunidades en demo con un panel mantiene su comportamiento', () => {
  test('al entrar en Comunidades abre el primer grupo aunque hubiera otro chat abierto', async () => {
    bus.resetConversationPanels(false);
    bus.activatePanel('left');
    bus.selectConversation(direct('otro'));
    const mount = await compileComponent<Record<string, never>>(
      'src/components/whatsapp/communities/CommunitiesView.svelte',
      `({ get selectedGroupJid() { return selectedGroupJid; } })`,
      {
        '../../../scripts/rail-totals': dataUrl('export function publishRailTotal() {}'),
        '../../../scripts/background-saver': dataUrl('export function startVisibleClock() { return () => {}; }'),
        '../../../lib/platform': dataUrl('export const isTauriRuntime = () => false;'),
        '../../../scripts/chats-store.svelte': storeUrl,
        '../../../scripts/f5-data': dataUrl(`
          export const loadCommunities = () => Promise.resolve([${JSON.stringify(community)}]);`),
        '../../../scripts/account-reset': dataUrl(`
          export const accountGeneration = () => 1;
          export const onAccountChange = () => () => {};`),
        '../../../scripts/media-data': dataUrl(`
          export const clearMediaCaches = () => {};
          export const isShellReady = () => true;`),
        '../../../scripts/retry': dataUrl('export const retryUntil = (fn) => Promise.resolve().then(fn);'),
        '../../../scripts/section-lifecycle': dataUrl(`
          export function watchSectionData() { return { isReleased: () => false, stop() {} }; }`),
        './CommunitiesList.svelte': COMPONENT,
      },
    );
    const mounted = mount({});
    await settle();
    windowTarget.dispatchEvent(new CustomEvent('shell-view-changed', { detail: { section: 'communities', panel: 'whatsapp' } }));
    for (let i = 0; i < 8; i += 1) await settle();
    const firstJid = bus.currentConversation()?.jid;
    expect(['11@g.us', '12@g.us']).toContain(firstJid ?? '');
    expect((mounted.read() as { selectedGroupJid: string | null }).selectedGroupJid).toBe(firstJid ?? null);
    const otherJid = firstJid === '11@g.us' ? '12@g.us' : '11@g.us';
    const group = (jid: string, name: string, archived = false) => ({
      jid, name, kind: 'group', archived, community_jid: '10@g.us',
    });
    // Punto 2: el nombre del grupo abierto se actualiza en su panel.
    store.setListStore({ communityChats: [group(firstJid!, 'Grupo nuevo')] });
    await settle();
    expect(bus.currentConversation()).toMatchObject({ jid: firstJid, name: 'Grupo nuevo', kind: 'group' });
    // Si el grupo abierto desaparece en demo, pasa al primero que quede (como antes).
    store.setListStore({
      communityChats: [group(otherJid, 'Otro')],
      archivedChats: [group(firstJid!, 'Grupo', true)],
    });
    for (let i = 0; i < 4; i += 1) await settle();
    expect(bus.currentConversation()?.jid).toBe(otherJid);
    mounted.stop();
  });
});
