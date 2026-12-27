import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import {
  fakeTextarea,
  keyboardEvent,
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

function setup(initial: string, editing = false) {
  const text = runtime.box(initial);
  const editMode = runtime.box(editing);
  const order: string[] = [];
  const mentionInputs: Array<unknown> = [];
  const mentionKeys: KeyboardEvent[] = [];
  let mentionHandlesKey = false;
  const typingUpdates: string[] = [];
  const changes: string[] = [];
  let submits = 0;
  let emojiClosed = 0;
  let autosizes = 0;
  let area: ReturnType<typeof fakeTextarea> | null = fakeTextarea(initial);
  let input!: ReturnType<typeof modules.input.createComposerInput>;
  const root = runtime.effectRoot(() => {
    input = modules.input.createComposerInput({
      getText: () => text.value,
      setText: (value: string) => { text.value = value; },
      getArea: () => area as unknown as HTMLTextAreaElement | null,
      editing: () => editMode.value,
      onchange: (value: string) => { changes.push(value); order.push('change'); },
      mention: {
        input: (target: HTMLTextAreaElement | null) => { mentionInputs.push(target); order.push('mention'); },
        handleKey: (event: KeyboardEvent) => { mentionKeys.push(event); return mentionHandlesKey; },
      },
      typing: { update: (value: string) => { typingUpdates.push(value); order.push('typing'); } },
      closeEmoji: () => { emojiClosed += 1; order.push('emoji'); },
      autosize: () => { autosizes += 1; order.push('autosize'); },
      submit: () => { submits += 1; order.push('submit'); },
    });
  });
  cleanups.push(root);
  runtime.flushSync();
  return {
    input, text, editMode, order, mentionInputs, mentionKeys, typingUpdates, changes,
    area: () => area, setArea: (next: typeof area) => { area = next; },
    setMentionHandlesKey: (value: boolean) => { mentionHandlesKey = value; },
    submits: () => submits,
    emojiClosed: () => emojiClosed, autosizes: () => autosizes,
  };
}

describe('entrada de texto e inserción en el cursor', () => {
  test('autosize ajusta el alto y lo limita a 120 px', () => {
    modules.input.autosizeTextarea(null);
    const area = fakeTextarea();
    area.scrollHeight = 40;
    modules.input.autosizeTextarea(area);
    expect(area.style.height).toBe('40px');
    area.scrollHeight = 200;
    modules.input.autosizeTextarea(area);
    expect(area.style.height).toBe('120px');
  });

  test('handleInput redimensiona, avisa a menciones y no anuncia en edición', () => {
    const state = setup('hola');
    const area = state.area()!;
    state.input.handleInput();
    expect(state.autosizes()).toBe(1);
    expect(state.mentionInputs).toEqual([area]);
    expect(state.changes).toEqual(['hola']);
    expect(state.typingUpdates).toEqual(['hola']);
    expect(state.order).toEqual(['autosize', 'mention', 'change', 'typing']);

    state.editMode.value = true;
    state.input.handleInput();
    expect(state.autosizes()).toBe(2);
    expect(state.mentionInputs).toEqual([area, area]);
    expect(state.changes).toEqual(['hola']);
    expect(state.typingUpdates).toEqual(['hola']);
  });

  test('handleKey respeta Shift, IME y menciones; Enter normal envía', () => {
    const state = setup('hola');
    state.setMentionHandlesKey(true);
    const consumed = keyboardEvent('Enter');
    state.input.handleKey(consumed.event);
    expect(state.mentionKeys).toEqual([consumed.event]);
    expect(consumed.prevented()).toBe(false);
    expect(state.submits()).toBe(0);

    state.setMentionHandlesKey(false);
    for (const item of [
      keyboardEvent('Enter', { shiftKey: true }),
      keyboardEvent('Enter', { isComposing: true }),
      keyboardEvent('Enter', { keyCode: 229 }),
      keyboardEvent('a'),
    ]) {
      state.input.handleKey(item.event);
      expect(item.prevented()).toBe(false);
    }
    expect(state.submits()).toBe(0);

    const normal = keyboardEvent('Enter');
    state.input.handleKey(normal.event);
    expect(normal.prevented()).toBe(true);
    expect(state.submits()).toBe(1);
  });

  test('insertTextAtCaret reemplaza la selección, cierra emojis, avisa el cambio y recoloca el cursor tras tick', async () => {
    const state = setup('hola mundo');
    const area = state.area()!;
    area.selectionStart = 5;
    area.selectionEnd = 10;
    state.input.insertTextAtCaret('😊');
    expect(state.text.value).toBe('hola 😊');
    expect(state.emojiClosed()).toBe(1);
    expect(state.changes).toEqual(['hola 😊']);
    expect(state.autosizes()).toBe(1);
    expect(state.order).toEqual(['emoji', 'change', 'autosize']);
    expect(state.mentionInputs).toEqual([]);
    expect(state.typingUpdates).toEqual([]);
    expect(area.focusCalls).toEqual([]);

    await settleComposer(runtime.flushSync);
    expect(state.mentionInputs).toEqual([area]);
    expect(state.typingUpdates).toEqual(['hola 😊']);
    expect(area.focusCalls).toEqual([undefined]);
    expect(area.selectionCalls).toEqual([[7, 7]]);
    expect(area.selectionStart).toBe(7);
    expect(state.order).toEqual(['emoji', 'change', 'autosize', 'mention', 'typing']);
  });

  test('en edición inserta sin anunciar borrador ni «escribiendo»', async () => {
    const state = setup('abc', true);
    const area = state.area()!;
    area.selectionStart = 3;
    area.selectionEnd = 3;
    state.input.insertTextAtCaret('X');
    expect(state.text.value).toBe('abcX');
    expect(state.emojiClosed()).toBe(1);
    expect(state.changes).toEqual([]);
    expect(state.autosizes()).toBe(1);
    await settleComposer(runtime.flushSync);
    expect(state.mentionInputs).toEqual([area]);
    expect(state.typingUpdates).toEqual([]);
    expect(area.focusCalls).toEqual([undefined]);
    expect(area.selectionCalls).toEqual([[4, 4]]);
  });

  test('sin textarea usa el final del texto y no enfoca ni mueve selección', async () => {
    const state = setup('abc');
    state.setArea(null);
    state.input.insertTextAtCaret('Z');
    expect(state.text.value).toBe('abcZ');
    expect(state.changes).toEqual(['abcZ']);
    await settleComposer(runtime.flushSync);
    expect(state.mentionInputs).toEqual([null]);
    expect(state.typingUpdates).toEqual(['abcZ']);
  });

  test('con el cursor colapsado inserta en medio sin borrar nada', async () => {
    const state = setup('ab');
    const area = state.area()!;
    area.selectionStart = 1;
    area.selectionEnd = 1;
    state.input.insertTextAtCaret('ñ');
    expect(state.text.value).toBe('añb');
    await settleComposer(runtime.flushSync);
    expect(area.selectionCalls).toEqual([[2, 2]]);
  });
});
