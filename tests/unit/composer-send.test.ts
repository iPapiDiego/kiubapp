import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import {
  fakeTextarea,
  loadComposerModules,
  loadHarnessRuntime,
  settleComposer,
  type HarnessRuntime,
} from '../fixtures/composer-harness';

let runtime: HarnessRuntime;
let modules: Awaited<ReturnType<typeof loadComposerModules>>;
const cleanups: Array<() => void> = [];

beforeAll(async () => {
  runtime = await loadHarnessRuntime();
  modules = await loadComposerModules();
});

afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
});

function setup(overrides: Record<string, unknown> = {}) {
  const text = runtime.box('hola');
  const order: string[] = [];
  const area = fakeTextarea('hola');
  let draft = 'borrador guardado';
  let outgoing: { text: string; mentions?: string[] } = {
    text: 'hola @Ana', mentions: ['34600@s.whatsapp.net'],
  };
  let resolveDropped: ((value: boolean) => void) | null = null;
  let droppedMode: 'resolve' | 'pending' | 'missing' = 'resolve';
  const calls = {
    changes: [] as string[], sends: [] as string[], droppedKinds: [] as string[],
    saveEdits: 0, stopTyping: 0, autosizes: 0, emojiClosed: 0, mediaClosed: 0, markedSent: 0,
    outgoingTexts: [] as string[],
  };
  const options: Record<string, any> = {
    editing: () => false,
    hasAttachments: () => false,
    getText: () => text.value,
    setText: (value: string) => { text.value = value; order.push(`set:${value}`); },
    getArea: () => area as unknown as HTMLTextAreaElement | null,
    getDraft: () => draft,
    outgoing: () => { calls.outgoingTexts.push(text.value); return outgoing; },
    saveEdit: async () => { calls.saveEdits += 1; order.push('saveEdit'); },
    stopTyping: () => { calls.stopTyping += 1; order.push('typing.stop'); },
    autosize: () => { calls.autosizes += 1; order.push('autosize'); },
    closeEmoji: () => { calls.emojiClosed += 1; order.push('emoji.close'); },
    closeMedia: () => { calls.mediaClosed += 1; order.push('media.close'); },
    markSent: () => { calls.markedSent += 1; order.push('markSent'); },
    onchange: (value: string) => { calls.changes.push(value); order.push(`change:${value}`); },
    onsend: (value: string) => { calls.sends.push(value); order.push(`send:${value}`); },
    get onsenddropped() {
      if (droppedMode === 'missing') return undefined;
      return (kind: string) => {
        calls.droppedKinds.push(kind);
        order.push(`dropped:${kind}`);
        if (droppedMode === 'pending') {
          return new Promise<boolean>((resolve) => { resolveDropped = resolve; });
        }
        return Promise.resolve(true);
      };
    },
    ...overrides,
  };
  let send!: ReturnType<typeof modules.send.createComposerSend>;
  const root = runtime.effectRoot(() => {
    send = modules.send.createComposerSend(options);
  });
  cleanups.push(root);
  runtime.flushSync();
  return {
    send, text, area, calls, order, options,
    setOutgoing: (value: { text: string; mentions?: string[] }) => { outgoing = value; },
    setDraft: (value: string) => { draft = value; },
    setDroppedMode: (value: 'resolve' | 'pending' | 'missing') => { droppedMode = value; },
    resolveDropped: (value: boolean) => { resolveDropped?.(value); },
  };
}

describe('envío del compositor', () => {
  test('en edición pide guardar y no envía ni limpia', () => {
    const state = setup({ editing: () => true });
    state.send.submit();
    expect(state.calls.saveEdits).toBe(1);
    expect(state.calls.sends).toEqual([]);
    expect(state.text.value).toBe('hola');
    expect(state.calls.markedSent).toBe(0);
    expect(state.calls.stopTyping).toBe(0);
  });

  test('con texto usa las menciones salientes, limpia y cierra emojis', () => {
    const state = setup();
    state.text.value = 'hola';
    state.send.submit();
    expect(state.calls.outgoingTexts).toEqual(['hola']);
    expect(state.calls.sends).toEqual(['hola @Ana']);
    expect(state.text.value).toBe('');
    expect(state.calls.changes).toEqual(['']);
    expect(state.calls.stopTyping).toBe(1);
    expect(state.calls.markedSent).toBe(1);
    expect(state.calls.emojiClosed).toBe(1);
    expect(state.area.style.height).toBe('auto');
    expect(state.order).toEqual([
      'typing.stop', 'markSent', 'send:hola @Ana', 'set:', 'change:', 'emoji.close',
    ]);
  });

  test('con texto en blanco no envía ni limpia nada', () => {
    const state = setup();
    state.text.value = '   ';
    state.setOutgoing({ text: '   ' });
    state.send.submit();
    expect(state.calls.outgoingTexts).toEqual(['   ']);
    expect(state.calls.sends).toEqual([]);
    expect(state.calls.markedSent).toBe(0);
    expect(state.calls.stopTyping).toBe(0);
    expect(state.calls.changes).toEqual([]);
    expect(state.text.value).toBe('   ');
  });

  test('con adjuntos envía la bandeja, marca el envío y restaura el borrador antes de esperar', async () => {
    const state = setup({ hasAttachments: () => true });
    state.setDroppedMode('pending');
    state.send.submit();
    expect(state.calls.sends).toEqual([]);
    expect(state.calls.markedSent).toBe(1);
    expect(state.calls.stopTyping).toBe(1);
    expect(state.calls.emojiClosed).toBe(1);
    expect(state.calls.mediaClosed).toBe(1);
    expect(state.calls.droppedKinds).toEqual(['document']);
    expect(state.text.value).toBe('borrador guardado');
    expect(state.calls.autosizes).toBe(0);
    expect(state.order).toEqual([
      'markSent', 'typing.stop', 'emoji.close', 'media.close',
      'dropped:document', 'set:borrador guardado',
    ]);
    await settleComposer(runtime.flushSync);
    expect(state.calls.autosizes).toBe(1);
    state.resolveDropped(true);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  test('sin onsenddropped marca el envío pero no toca la bandeja ni el borrador', () => {
    const state = setup({ hasAttachments: () => true });
    state.setDroppedMode('missing');
    state.text.value = 'texto actual';
    state.send.submit();
    expect(state.calls.markedSent).toBe(1);
    expect(state.calls.stopTyping).toBe(0);
    expect(state.calls.emojiClosed).toBe(0);
    expect(state.calls.mediaClosed).toBe(0);
    expect(state.text.value).toBe('texto actual');
  });

  test('sendTray directo espera al envío y redimensiona tras tick', async () => {
    const state = setup();
    state.setDraft('otro borrador');
    await state.send.sendTray();
    expect(state.calls.droppedKinds).toEqual(['document']);
    expect(state.text.value).toBe('otro borrador');
    await settleComposer(runtime.flushSync);
    expect(state.calls.autosizes).toBe(1);
  });
});
