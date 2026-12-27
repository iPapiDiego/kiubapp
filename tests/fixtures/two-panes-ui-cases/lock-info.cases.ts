/** B1/B3: bloquear con chats abiertos no lanza y la ficha de persona tiene × que cierra todo. */
import { afterEach, describe, expect, test } from 'bun:test';
import { bus, chat, composer, emit, invokes, msg, mount, overrideInvoke, reset, single, split, wait, type Mounted } from '../two-panes-ui/panes';

const stops: Mounted[] = [];
afterEach(async () => {
  stops.splice(0).forEach((view) => view.stop());
  const { closeChatInfo } = await import('../../../src/scripts/chat-info-panel.svelte');
  const { personCache } = await import('../../../src/scripts/people-data');
  const { clearChatAvatars } = await import('../../../src/scripts/chat-avatar');
  const { dropSends } = await import('../../../src/scripts/undo-send');
  closeChatInfo();
  personCache.release();
  clearChatAvatars();
  dropSends();
  await reset();
});

function allGettersSafe(view: Mounted): void {
  for (const node of view.nodes) {
    for (const name of node.names) {
      expect(() => node.get(name)).not.toThrow();
    }
  }
}

describe('B1 · bloquear con un chat abierto', () => {
  test('un panel con chat e información abierta no lanza al bloquear', async () => {
    const { openChatInfo } = await import('../../../src/scripts/chat-info-panel.svelte');
    const left = await single('a');
    openChatInfo('a');
    window.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
    await wait(20);
    allGettersSafe(left);
  });

  test('dos paneles con chat e información abierta no lanzan al bloquear', async () => {
    const { openChatInfo } = await import('../../../src/scripts/chat-info-panel.svelte');
    const { left, right } = await split('a', 'b');
    openChatInfo('b');
    window.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
    await wait(20);
    allGettersSafe(left);
    allGettersSafe(right);
  });
});

describe('B3 · la ficha de persona tiene × que cierra todo el panel', () => {
  test('× existe con la ficha abierta, tiene etiqueta accesible y cierra todo', async () => {
    const { chatInfoPanel, closeChatInfo, openChatInfo } = await import('../../../src/scripts/chat-info-panel.svelte');
    closeChatInfo();
    openChatInfo('a');
    chatInfoPanel.person = { jid: 'p1@s.whatsapp.net', name: 'Ana', chatJid: 'a' };
    const view = await mount('src/components/whatsapp/info/ChatInfoPanel.svelte', {
      chat: { jid: 'a', name: 'Chat a', kind: 'direct', last: null, unread: 0, pinned: false, archived: false, muted: false, favorite: false },
    });
    stops.push(view);
    await wait(20);
    const close = view.shown('button').find((n) => n.get('aria-label') === 'Cerrar información');
    expect(close).toBeDefined();
    expect(close!.get('class')).toContain('chat-info-close');
    expect(close!.get('class')).toContain('h-11 w-11');
    close!.get('onclick')();
    expect(chatInfoPanel.open).toBe(false);
    expect(chatInfoPanel.person as unknown).toBeNull();
  });

  test('«Volver» sigue llevando a la información sin cerrar el panel', async () => {
    const { chatInfoPanel, closeChatInfo, openChatInfo } = await import('../../../src/scripts/chat-info-panel.svelte');
    overrideInvoke('wa_person_info', () => ({ jid: 'p1@s.whatsapp.net', name: 'Ana', phone: null, about: 'Hola', common_groups: [] }));
    closeChatInfo();
    openChatInfo('a');
    chatInfoPanel.person = { jid: 'p1@s.whatsapp.net', name: 'Ana', chatJid: 'a' };
    const person = await mount('src/components/whatsapp/info/PersonCard.svelte', {
      target: { jid: 'p1@s.whatsapp.net', name: 'Ana', chatJid: 'a' },
    });
    stops.push(person);
    await wait(20);
    const back = person.shown('button').find((n) => String(n.get('class')).includes('glass-button'));
    expect(back).toBeDefined();
    back!.get('onclick')();
    expect(chatInfoPanel.person).toBeNull();
    expect(chatInfoPanel.open).toBe(true);
  });

  test('linux.css coloca la × de la ficha igual que la de información y el botón es hijo directo del aside', async () => {
    const { readFileSync } = await import('node:fs');
    const linux = readFileSync('src/styles/linux.css', 'utf8');
    expect(linux).toContain('aside.chat-info > .chat-info-close');
    const panel = readFileSync('src/components/whatsapp/info/ChatInfoPanel.svelte', 'utf8');
    const closeAt = panel.indexOf('chat-info-close');
    const scrollAt = panel.indexOf('data-chat-info-scroll');
    expect(closeAt).toBeGreaterThan(-1);
    expect(closeAt).toBeLessThan(scrollAt);
    expect(panel).toContain('onclick={closeChatInfo}');
  });
});

describe('foto de cabecera al cambiar el objeto del chat con el mismo jid', () => {
  test('renombrar el chat no pierde la suscripción a wa://avatar-changed', async () => {
    const { clearChatAvatars } = await import('../../../src/scripts/chat-avatar');
    clearChatAvatars();
    let png = 'data:image/png;base64,QU5URQ==';
    overrideInvoke('wa_chat_avatar', () => ({ png }));
    const view = await single('a');
    await wait(30);
    expect(view.props('HeaderIdentity').avatar).toBe(png);
    // refreshOpenConversations sustituye el objeto chat aunque el jid no cambie.
    bus.refreshOpenConversations([{ jid: 'a', name: 'Chat a rebautizado', kind: 'direct' }]);
    await wait(20);
    expect(view.props('HeaderIdentity').avatar).toBe(png);
    png = 'data:image/png;base64,TlVFVkE=';
    emit('wa://avatar-changed', { jid: 'a' });
    await wait(50);
    expect(view.props('HeaderIdentity').avatar).toBe(png);
  });
});

function hasEmptyJid(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some(hasEmptyJid);
  for (const [key, child] of Object.entries(value)) {
    if ((key === 'jid' || key === 'chatJid' || key === 'chat_jid') && child === '') return true;
    if (hasEmptyJid(child)) return true;
  }
  return false;
}

describe('estado pendiente al bloquear o cambiar de cuenta', () => {
  for (const mode of ['lock', 'account'] as const) {
    for (const two of [false, true]) {
      test(`${mode} · ${two ? 'dos paneles' : 'un panel'}: nada usa jid vacío y el borrador vuelve al desbloquear`, async () => {
        await reset();
        const { holdSend, pendingUndo } = await import('../../../src/scripts/undo-send');
        type Draft = { chat_jid: string; text: string; mentions: never[] };
        const drafts = new Map<string, Draft>();
        const revisions = new Map<string, number>();
        overrideInvoke('wa_draft_generation', () => [1, 0]);
        overrideInvoke('wa_draft_get', (a) => {
          if (!a.jid) throw new Error('draft_get con jid vacío');
          return drafts.get(a.jid) ?? null;
        });
        overrideInvoke('wa_draft_update', (a) => {
          const d = a.draft as Draft | undefined;
          if (!d || !d.chat_jid) throw new Error('draft_update con jid vacío');
          if (a.revision <= (revisions.get(d.chat_jid) ?? 0)) return null;
          revisions.set(d.chat_jid, a.revision);
          if (d.text) drafts.set(d.chat_jid, { chat_jid: d.chat_jid, text: d.text, mentions: d.mentions ?? [] });
          else drafts.delete(d.chat_jid);
          return null;
        });
        let left: Mounted;
        let right: Mounted | null = null;
        if (two) {
          const panes = await split('a', 'b');
          left = panes.left;
          right = panes.right;
        } else {
          left = await single('a');
        }
        await wait(20);
        composer(left).onchange('borrador a');
        if (right) composer(right!).onchange('borrador b');
        await wait(230);
        expect(drafts.get('a')?.text).toBe('borrador a');
        if (two) expect(drafts.get('b')?.text).toBe('borrador b');

        // Cita, grabación y deshacer pendientes en el mismo escenario.
        left.props('MessageList').onreply(msg('cita-a', 'a'));
        if (right) right.props('MessageList').onreply(msg('cita-b', 'b'));
        await composer(left).voice.start();
        await wait(25);
        let delivered = 0;
        let reverted = 0;
        holdSend('a', 10, () => { delivered += 1; }, () => { reverted += 1; });
        if (two) holdSend('b', 10, () => { delivered += 1; }, () => { reverted += 1; });

        if (mode === 'account') {
          // El módulo de cuenta solo avisa de un reset si venía de conectado.
          window.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'connected' } }));
          await wait(20);
        }
        const before = invokes.length;
        if (mode === 'lock') {
          window.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
        } else {
          window.dispatchEvent(new CustomEvent('wa-state-change', { detail: { state: 'logged_out' } }));
        }
        await wait(260);
        // Evaluar también todos los getters de props como hace Svelte al desmontar.
        allGettersSafe(left);
        if (right) allGettersSafe(right);
        await wait(10);
        const during = invokes.slice(before);
        const bad = during.filter((call) => hasEmptyJid(call.args));
        expect(bad).toEqual([]);
        expect(during.some((call) => call.cmd === 'wa_voice_send' || call.cmd === 'wa_send_text')).toBe(false);
        expect(delivered).toBe(0);
        expect(reverted).toBe(0);
        expect(pendingUndo('a')).toBeNull();
        if (two) expect(pendingUndo('b')).toBeNull();
        expect(drafts.get('a')?.text).toBe('borrador a');
        if (two) expect(drafts.get('b')?.text).toBe('borrador b');

        if (mode === 'lock') {
          window.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: false } }));
          await wait(20);
          bus.activatePanel('left');
          bus.selectConversation(chat('a'));
          if (two) bus.openBeside(chat('b'));
          await wait(90);
          expect(composer(left).getDraft()).toBe('borrador a');
          if (right) expect(composer(right).getDraft()).toBe('borrador b');
          const after = invokes.slice(before).filter((call) => hasEmptyJid(call.args));
          expect(after).toEqual([]);
        }
        await reset();
      });
    }
  }
});
