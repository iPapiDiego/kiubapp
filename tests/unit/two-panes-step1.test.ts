/**
 * 3e · paso 1: preparar sin cambiar nada visible (L1, L2, L5, L6).
 * Pruebas nuevas de lo que el informe dejó sin cubrir: foco dentro del panel,
 * salto y búsqueda con jid, y «al final del chat» / lectura pendiente por raíz.
 */
import { describe, expect, test } from 'bun:test';
import { compileComponent, settle } from '../fixtures/svelte-script-harness';
import { loadComposerModules, loadHarnessRuntime } from '../fixtures/composer-harness';
import { focusPanelComposer, watchComposerFocus } from '../../src/scripts/conversation-focus';
import {
  CHAT_SEARCH_EVENT, chatSearchForChat, onMessageJump, requestChatSearch,
  requestMessageJump, selectConversation, currentConversation,
} from '../../src/scripts/conversation-bus';
import { atConversationBottom } from '../../src/scripts/conversation-logic';
import { watchPendingRead } from '../../src/scripts/conversation-read-watch';
import {
  clearLinkPreviewSession, setOutgoingLinkPreview, takeOutgoingLinkPreview,
} from '../../src/scripts/link-preview-session';
import { showChatCalls, visibleChatCalls } from '../../src/scripts/chat-calls';

const dataUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;

type Listener = (event: Event) => void;

function eventTarget() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    listeners,
    addEventListener(type: string, listener: Listener): void {
      const set = listeners.get(type) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(type, set);
    },
    removeEventListener(type: string, listener: Listener): void {
      listeners.get(type)?.delete(listener);
    },
    fire(type: string, event: unknown): void {
      for (const listener of [...(listeners.get(type) ?? [])]) listener(event as Event);
    },
    count(type?: string): number {
      if (type) return listeners.get(type)?.size ?? 0;
      let total = 0;
      for (const set of listeners.values()) total += set.size;
      return total;
    },
  };
}

async function withGlobals<T>(
  values: Record<string, unknown>,
  run: () => Promise<T> | T,
): Promise<T> {
  const previous = Object.fromEntries(
    Object.keys(values).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(values)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  try {
    return await run();
  } finally {
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete (globalThis as Record<string, unknown>)[key];
    }
  }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const fakeArea = (value = 'hola') => {
  const focusCalls: unknown[] = [];
  const selectionCalls: [number, number][] = [];
  const area = {
    value,
    selectionStart: value.length,
    selectionEnd: value.length,
    scrollHeight: 40,
    scrollTop: 0,
    focusCalls,
    selectionCalls,
    getClientRects: () => [{}],
    focus(options?: unknown) { focusCalls.push(options); },
    setSelectionRange(start: number, end: number) {
      area.selectionStart = start;
      area.selectionEnd = end;
      selectionCalls.push([start, end]);
    },
  };
  return area;
};

const fakeButton = () => {
  const focusCalls: unknown[] = [];
  return {
    focusCalls,
    getClientRects: () => [{}],
    focus(options?: unknown) { focusCalls.push(options); },
  };
};

describe('3e-1 · foco dentro de la raíz de su panel (L2)', () => {
  test('el cuadro y la selección se buscan en la raíz del panel, no en el documento', async () => {
    const documentInput = fakeButton();
    const rootInput = fakeButton();
    const root = {
      querySelector: (selector: string) => selector === '.composer-input' ? rootInput : null,
    };
    const document = {
      querySelector: (selector: string) => selector === '.composer-input' ? documentInput : null,
    };
    await withGlobals({ document }, async () => {
      expect(focusPanelComposer(() => root as unknown as ParentNode)).toBe(true);
      expect(rootInput.focusCalls).toEqual([undefined]);
      expect(documentInput.focusCalls).toEqual([]);
      expect(focusPanelComposer()).toBe(true);
      expect(documentInput.focusCalls).toEqual([undefined]);
    });
  });

  test('watchComposerFocus mira el buscador en su raíz y las capas en todo el documento', async () => {
    const win = eventTarget();
    const doc = eventTarget();
    let rootSearch: unknown = null;
    let documentLayer: unknown = null;
    const documentTarget = Object.assign(doc, {
      activeElement: null,
      documentElement: { dataset: { locked: 'false' } },
      // Un buscador visible en el documento no cuenta: el del chat vive en su panel.
      querySelector: () => ({ getClientRects: () => [{}] }),
      querySelectorAll: () => (documentLayer ? [documentLayer] : []),
    });
    const root = {
      querySelector: (selector: string) => selector.includes('[data-chat-search]') ? rootSearch : null,
      querySelectorAll: () => [],
    };
    const area = fakeArea();
    await withGlobals({ window: win, document: documentTarget }, async () => {
      let active = false;
      const stop = watchComposerFocus(() => area as unknown as HTMLTextAreaElement, () => false, {
        root: () => root as unknown as ParentNode,
        active: () => active,
      });
      await wait(50);
      expect(area.focusCalls).toEqual([]);
      active = true;
      const clickRow = () => doc.fire('click', { type: 'click', target: { closest: (selector: string) => selector === '[id^="chat-option-"]' ? {} : null } });
      clickRow();
      await wait(50);
      expect(area.focusCalls).toEqual([{ preventScroll: true }]);
      expect(area.selectionCalls).toEqual([[4, 4]]);
      // Una capa abierta en document.body retiene el foco (menús, paleta, visor).
      documentLayer = { getClientRects: () => [{}] };
      clickRow();
      await wait(50);
      expect(area.focusCalls).toHaveLength(1);
      documentLayer = null;
      // El buscador del propio panel sí impide quitarle el foco al cuadro.
      rootSearch = { getClientRects: () => [{}] };
      clickRow();
      await wait(50);
      expect(area.focusCalls).toHaveLength(1);
      rootSearch = null;
      clickRow();
      await wait(50);
      expect(area.focusCalls).toHaveLength(2);
      stop();
      expect(doc.count()).toBe(0);
      expect(win.count()).toBe(0);
    });
  });

  test('SelectionBar enfoca el cuadro, abre Esc y busca filas dentro de su raíz', async () => {
    const selectionStub = dataUrl('export const messageSelection = { count: 0, items: new Map(), clear() { globalThis.__selectionClears = (globalThis.__selectionClears ?? 0) + 1; } };');
    const mount = await compileComponent<{
      readOnly: boolean; onstar: () => void; getRoot: () => ParentNode;
    }>(
      'src/components/whatsapp/conversation/SelectionBar.svelte',
      '({ leave, onKey, scope })',
      {
        '../../../scripts/action-rules': dataUrl('export function canDeleteForMe() { return true; }'),
        '../../../scripts/chat-actions.svelte': dataUrl('export const chatActions = { open() {} };'),
        '../../../scripts/export-print.svelte': dataUrl('export function startExportPdf() {}'),
        '../../../scripts/forward.svelte': dataUrl('export function announce() {} export const forwarding = { open() {} };'),
        '../../../scripts/forward-logic': dataUrl('export function canForward() { return true; }'),
        '../../../scripts/message-selection.svelte': selectionStub,
        '../../../scripts/selection-logic': dataUrl('export const MAX_SELECTED = 100; export function selectedInOrder(items) { return [...items.values()]; } export function selectionText() { return "texto"; }'),
        '../../ui/Icon.svelte': dataUrl('export default function Icon() {}'),
      },
    );
    const docInput = fakeButton();
    const rootInput = fakeButton();
    const marked = fakeButton();
    const docMarked = fakeButton();
    const documentTarget = {
      querySelector: (selector: string) => selector === '.composer-input' ? docInput : docMarked,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const win = eventTarget();
    const selection = globalThis as unknown as { __selectionClears?: number };
    let dialogOpen = false;
    const root = {
      querySelector(selector: string) {
        if (selector === '[data-select-row][aria-checked="true"]') return marked;
        if (selector === '.composer-input') return rootInput;
        if (selector === 'dialog[open]') return dialogOpen ? {} : null;
        return null;
      },
    };
    await withGlobals({ window: win, document: documentTarget }, async () => {
      selection.__selectionClears = 0;
      const mounted = mount({ readOnly: false, onstar: () => {}, getRoot: () => root as unknown as ParentNode });
      await settle();
      expect(marked.focusCalls).toEqual([{ preventScroll: true }]);
      expect(docMarked.focusCalls).toEqual([]);
      const api = mounted.read() as {
        leave(): void;
        onKey(event: KeyboardEvent): void;
      };
      const escape = () => {
        let prevented = false;
        let stopped = false;
        const event = {
          key: 'Escape',
          defaultPrevented: false,
          preventDefault() { prevented = true; },
          stopPropagation() { stopped = true; },
        } as unknown as KeyboardEvent;
        return { event, prevented: () => prevented, stopped: () => stopped };
      };
      dialogOpen = true;
      const blocked = escape();
      api.onKey(blocked.event);
      expect([blocked.prevented(), selection.__selectionClears]).toEqual([false, 0]);
      dialogOpen = false;
      const allowed = escape();
      api.onKey(allowed.event);
      expect([allowed.prevented(), allowed.stopped(), selection.__selectionClears]).toEqual([true, true, 1]);
      await settle();
      expect(rootInput.focusCalls).toEqual([undefined]);
      expect(docInput.focusCalls).toEqual([]);
      mounted.stop();
    });
  });

  test('ActionModal devuelve el foco al cuadro de su panel al cerrar', async () => {
    const mount = await compileComponent<{
      title: string; children: null; buttons: null; getRoot: () => ParentNode;
    }>(
      'src/components/whatsapp/conversation/ActionModal.svelte',
      '({})',
      { '../../../scripts/chat-actions.svelte': dataUrl('export const chatActions = { close() {} };') },
    );
    const docInput = fakeButton();
    const rootInput = fakeButton();
    const documentTarget = {
      activeElement: null,
      querySelector: (selector: string) => selector === '.composer-input' ? docInput : null,
    };
    const root = {
      querySelector: (selector: string) => selector === '.composer-input' ? rootInput : null,
    };
    await withGlobals({ document: documentTarget }, async () => {
      const mounted = mount({ title: 'Prueba', children: null, buttons: null, getRoot: () => root as unknown as ParentNode });
      await settle();
      mounted.stop();
      await settle();
      expect(rootInput.focusCalls).toEqual([undefined]);
      expect(docInput.focusCalls).toEqual([]);
    });
  });
});

describe('3e-1 · salto y búsqueda con jid (L1, L2)', () => {
  test('el salto llega solo al chat indicado y sin jid conserva el aviso global de un panel', () => {
    const seenA: string[] = [];
    const seenB: string[] = [];
    const seenAll: string[] = [];
    const offA = onMessageJump((id) => seenA.push(id), 'a');
    const offB = onMessageJump((id) => seenB.push(id), 'b');
    const offAll = onMessageJump((id) => seenAll.push(id));
    requestMessageJump('m1', 'a');
    expect([seenA, seenB, seenAll]).toEqual([['m1'], [], ['m1']]);
    requestMessageJump('m2', 'b');
    expect([seenA, seenB, seenAll]).toEqual([['m1'], ['m2'], ['m1', 'm2']]);
    requestMessageJump('m3');
    expect([seenA, seenB, seenAll]).toEqual([['m1', 'm3'], ['m2', 'm3'], ['m1', 'm2', 'm3']]);
    offA();
    requestMessageJump('m4', 'a');
    expect([seenA, seenB]).toEqual([['m1', 'm3'], ['m2', 'm3']]);
    offB();
    offAll();
  });

  test('el aviso de búsqueda viaja con el jid de su chat y el que no lo trae vale para todos', async () => {
    const win = new EventTarget();
    await withGlobals({ window: win }, () => {
      const events: Event[] = [];
      win.addEventListener(CHAT_SEARCH_EVENT, (event) => events.push(event));
      requestChatSearch('a');
      requestChatSearch();
      expect(events).toHaveLength(2);
      expect((events[0] as CustomEvent<{ jid?: string }>).detail).toEqual({ jid: 'a' });
      expect(chatSearchForChat(events[0]!, 'a')).toBe(true);
      expect(chatSearchForChat(events[0]!, 'b')).toBe(false);
      expect(chatSearchForChat(events[1]!, 'a')).toBe(true);
      expect(chatSearchForChat(events[1]!, 'b')).toBe(true);
    });
  });

  test('ConversationSearch salta con su jid y admite id por panel', async () => {
    const mount = await compileComponent<{
      jid: string; onclose: () => void; onjump: (id: string, jid: string) => void; inputId?: string;
    }>(
      'src/components/whatsapp/conversation/ConversationSearch.svelte',
      '({ choose, searchId, search })',
      { '../../ui/Icon.svelte': dataUrl('export default function Icon() {}') },
    );
    const win = eventTarget();
    await withGlobals({ window: win }, async () => {
      const jumps: [string, string][] = [];
      const mounted = mount({
        jid: 'chat-a', onclose: () => {}, onjump: (id, jid) => jumps.push([id, jid]), inputId: 'chat-search-left',
      });
      await settle();
      const api = mounted.read() as {
        choose(result: { id: string }): void;
        searchId: string;
      };
      expect(api.searchId).toBe('chat-search-left');
      api.choose({ id: 'm1' });
      expect(jumps).toEqual([['m1', 'chat-a']]);
      mounted.stop();
      const other = mount({ jid: 'chat-b', onclose: () => {}, onjump: () => {} });
      await settle();
      expect((other.read() as { searchId: string }).searchId).toBe('chat-search');
      other.stop();
    });
  });

  test('MessageList registra su salto con el jid de su chat', async () => {
    const { readFileSync } = await import('node:fs');
    const source = readFileSync('src/components/whatsapp/conversation/MessageList.svelte', 'utf8');
    expect(source).toContain('onMessageJump((id) => void scroll.jumpToMessage(id), chatJid)');
  });
});

describe('3e-1 · al final del chat y lectura pendiente por raíz (L5)', () => {
  const logAt = (scrollTop: number) => ({ scrollHeight: 1000, clientHeight: 580, scrollTop });
  const rootWith = (log: ReturnType<typeof logAt> | null) => ({
    querySelector: (selector: string) => selector === '[role="log"]' ? log : null,
  });

  test('atConversationBottom mide el registro de la raíz indicada', async () => {
    const panelA = rootWith(logAt(400));
    const panelB = rootWith(logAt(0));
    expect(atConversationBottom(panelA as unknown as ParentNode)).toBe(true);
    expect(atConversationBottom(panelB as unknown as ParentNode)).toBe(false);
    expect(atConversationBottom(rootWith(null) as unknown as ParentNode)).toBe(true);
    const documentTarget = {
      querySelector: (selector: string) => selector === '#conversation-slot [role="log"]' ? logAt(0) : null,
    };
    await withGlobals({ document: documentTarget }, () => {
      // Sin raíz (un solo panel) sigue mirando el registro único del documento.
      expect(atConversationBottom()).toBe(false);
    });
  });

  test('watchPendingRead solo marca al llegar al final del registro de su raíz', async () => {
    const win = eventTarget();
    const doc = eventTarget();
    const documentTarget = Object.assign(doc, {
      querySelector: () => null,
    });
    const log = logAt(0);
    const otherLog = logAt(400);
    const scrollHandlers: Listener[] = [];
    const removed: Listener[] = [];
    const root = {
      querySelector: (selector: string) => selector === '[role="log"]' ? log : null,
      addEventListener(type: string, listener: Listener) {
        if (type === 'scroll') scrollHandlers.push(listener);
      },
      removeEventListener(type: string, listener: Listener) {
        if (type === 'scroll') removed.push(listener);
      },
      scroll(target: unknown) {
        for (const listener of [...scrollHandlers]) listener({ target } as unknown as Event);
      },
    };
    await withGlobals({ window: win, document: documentTarget }, () => {
      let pending = true;
      let marks = 0;
      const stop = watchPendingRead(() => pending, () => { marks += 1; }, root as unknown as ParentNode);
      // Un desplazamiento de otro panel no cuenta para esta raíz.
      root.scroll(otherLog);
      expect(marks).toBe(0);
      root.scroll(log);
      expect(marks).toBe(0);
      log.scrollTop = 400;
      root.scroll(log);
      expect(marks).toBe(1);
      pending = false;
      root.scroll(log);
      expect(marks).toBe(1);
      // Recuperar el foco con pendiente también marca, como hasta ahora.
      pending = true;
      win.fire('focus', new Event('focus'));
      expect(marks).toBe(2);
      doc.fire('visibilitychange', new Event('visibilitychange'));
      expect(marks).toBe(3);
      stop();
      expect(scrollHandlers.length).toBe(1);
      expect(removed).toEqual(scrollHandlers);
      expect(win.count()).toBe(0);
      expect(doc.count()).toBe(0);
    });
  });
});

describe('3e-1 · estado por chat preparado sin cambiar el de un panel (L1, L2, L6)', () => {
  test('las tarjetas salientes y su limpieza son por chat', () => {
    const preview = (name: string) => ({ url: `https://${name}.example`, token: name }) as never;
    clearLinkPreviewSession();
    setOutgoingLinkPreview('a', preview('uno'));
    setOutgoingLinkPreview('b', preview('dos'));
    setOutgoingLinkPreview('a', null);
    expect(takeOutgoingLinkPreview('a', 'https://uno.example')).toBeNull();
    expect(takeOutgoingLinkPreview('b', 'https://dos.example')).toMatchObject({ token: 'dos' });
    expect(takeOutgoingLinkPreview('b', 'https://dos.example')).toBeNull();
    setOutgoingLinkPreview('a', preview('uno'));
    setOutgoingLinkPreview('b', preview('dos'));
    clearLinkPreviewSession();
    expect(takeOutgoingLinkPreview('a', 'https://uno.example')).toBeNull();
    expect(takeOutgoingLinkPreview('b', 'https://dos.example')).toBeNull();
  });

  test('las llamadas se guardan y se leen por chat', () => {
    const callA = [{ id: 'la' }] as never;
    const callB = [{ id: 'lb' }] as never;
    showChatCalls('a', callA);
    showChatCalls('b', callB);
    expect(visibleChatCalls('a')).toEqual(callA);
    expect(visibleChatCalls('b')).toEqual(callB);
    selectConversation({ jid: 'a', name: 'a', kind: 'direct' });
    expect(currentConversation()?.jid).toBe('a');
    expect(visibleChatCalls()).toEqual(callA);
    showChatCalls('a', []);
    expect(visibleChatCalls('a')).toEqual([]);
    expect(visibleChatCalls('b')).toEqual(callB);
    selectConversation(null);
    expect(visibleChatCalls()).toEqual([]);
    showChatCalls('b', []);
  });

  test('el borrador restaurado solo lo atiende el cuadro de su chat', async () => {
    const runtime = await loadHarnessRuntime();
    const { editing } = await loadComposerModules();
    const win = eventTarget();
    await withGlobals({ window: win }, async () => {
      const text = runtime.box('');
      const stop = runtime.effectRoot(() => editing.watchDraftRestore({
        jid: 'a',
        getText: () => text.value,
        isEditing: () => false,
        getDraft: () => 'borrador de a',
        setText: (value: string) => { text.value = value; },
        autosize: () => {},
      }));
      runtime.flushSync();
      const event = (detail: Record<string, unknown>) =>
        Object.assign(new Event('wa-draft-restored'), { detail }) as unknown as Event;
      win.fire('wa-draft-restored', event({ jid: 'b', replace: true }));
      expect(text.value).toBe('');
      win.fire('wa-draft-restored', event({ jid: 'a', replace: true }));
      expect(text.value).toBe('borrador de a');
      text.value = '';
      // Los avisos antiguos sin jid se siguen atendiendo como hasta ahora.
      win.fire('wa-draft-restored', new Event('wa-draft-restored'));
      expect(text.value).toBe('borrador de a');
      stop();
      runtime.flushSync();
      expect(win.count()).toBe(0);
    });
  });
});
