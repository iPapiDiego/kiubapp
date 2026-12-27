import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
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
const priorWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');

function message(overrides: Partial<Message> = {}): Message {
  return {
    id: 'm1',
    chat_jid: 'chat@s.whatsapp.net',
    sender_jid: 'yo@s.whatsapp.net',
    sender_name: 'Yo',
    from_me: true,
    timestamp: 1,
    kind: 'text',
    text: 'hola',
    caption: null,
    media: null,
    quoted: null,
    reactions: [],
    status: 'sent',
    edited: false,
    starred: false,
    ...overrides,
  };
}

class FakeWindow {
  listeners = new Map<string, Set<EventListener>>();
  addCount = 0;
  removeCount = 0;
  addEventListener(type: string, listener: EventListener): void {
    this.addCount += 1;
    const set = this.listeners.get(type) ?? new Set();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: EventListener): void {
    this.removeCount += 1;
    this.listeners.get(type)?.delete(listener);
  }
  dispatchEvent(event: Event): boolean {
    for (const listener of [...(this.listeners.get(event.type) ?? [])]) listener(event);
    return true;
  }
}

beforeAll(async () => {
  runtime = await loadHarnessRuntime();
  modules = await loadComposerModules();
});

afterEach(() => {
  while (cleanups.length) cleanups.pop()!();
  if (priorWindow) Object.defineProperty(globalThis, 'window', priorWindow);
  else delete (globalThis as Record<string, unknown>).window;
});

describe('edición del compositor', () => {
  test('aparta el borrador al entrar, carga el texto editable y lo devuelve al salir', async () => {
    const editing = runtime.box<Message | null>(null);
    const text = runtime.box('borrador');
    const area = fakeTextarea('borrador');
    const calls = {
      autosize: 0, stopTyping: 0, closeMenus: 0, save: [] as string[],
      selection: [] as [number, number][], focus: 0,
    };
    const originalFocus = area.focus.bind(area);
    area.focus = (options?: unknown) => { calls.focus += 1; originalFocus(options); };
    const originalSelection = area.setSelectionRange.bind(area);
    area.setSelectionRange = (start: number, end: number) => {
      calls.selection.push([start, end]);
      originalSelection(start, end);
    };

    let controller!: ReturnType<typeof modules.editing.createComposerEditing>;
    const root = runtime.effectRoot(() => {
      controller = modules.editing.createComposerEditing({
        editing: () => editing.value,
        getText: () => text.value,
        setText: (value: string) => { text.value = value; },
        getArea: () => area as unknown as HTMLTextAreaElement,
        autosize: () => { calls.autosize += 1; },
        stopTyping: () => { calls.stopTyping += 1; },
        closeMenus: () => { calls.closeMenus += 1; },
        save: (value: string) => { calls.save.push(value); return Promise.resolve(true); },
      });
    });
    cleanups.push(root);
    runtime.flushSync();
    expect(text.value).toBe('borrador');
    expect(calls).toEqual({ autosize: 0, stopTyping: 0, closeMenus: 0, save: [], selection: [], focus: 0 });

    editing.value = message({ id: 'm1', kind: 'text', text: 'hola mundo' });
    runtime.flushSync();
    await settleComposer(runtime.flushSync);
    expect(text.value).toBe('hola mundo');
    expect(calls.stopTyping).toBe(1);
    expect(calls.closeMenus).toBe(1);
    expect(calls.autosize).toBe(1);
    expect(calls.focus).toBe(1);
    expect(calls.selection).toEqual([[10, 10]]);
    expect(controller.saving).toBe(false);

    // Pasar a otro mensaje editado no pisa el borrador apartado.
    editing.value = message({ id: 'm2', kind: 'image', text: null, caption: 'pie de foto' });
    runtime.flushSync();
    await settleComposer(runtime.flushSync);
    expect(text.value).toBe('pie de foto');
    expect(calls.stopTyping).toBe(2);
    expect(calls.closeMenus).toBe(2);
    expect(calls.selection.at(-1)).toEqual([11, 11]);

    // Un tipo sin texto editable deja el cuadro vacío.
    editing.value = message({ id: 'm3', kind: 'document', text: null, caption: null });
    runtime.flushSync();
    await settleComposer(runtime.flushSync);
    expect(text.value).toBe('');

    // Salir devuelve el borrador original y vuelve a enfocar al final.
    editing.value = null;
    runtime.flushSync();
    await settleComposer(runtime.flushSync);
    expect(text.value).toBe('borrador');
    expect(calls.stopTyping).toBe(4);
    expect(calls.selection.at(-1)).toEqual([8, 8]);
    expect(calls.focus).toBe(4);

    // Varios flush seguidos no repiten el trabajo ni provocan bucles.
    for (let i = 0; i < 5; i += 1) {
      runtime.flushSync();
      await settleComposer(runtime.flushSync);
    }
    expect(calls.stopTyping).toBe(4);
    expect(calls.focus).toBe(4);
  });

  test('guardar ignora texto vacío y doble envío mientras guarda', async () => {
    const editing = runtime.box<Message | null>(null);
    const text = runtime.box('   ');
    let resolveSave: ((value: boolean) => void) | null = null;
    const saved: string[] = [];
    let controller!: ReturnType<typeof modules.editing.createComposerEditing>;
    const root = runtime.effectRoot(() => {
      controller = modules.editing.createComposerEditing({
        editing: () => editing.value,
        getText: () => text.value,
        setText: (value: string) => { text.value = value; },
        getArea: () => null,
        autosize: () => {},
        stopTyping: () => {},
        closeMenus: () => {},
        save: (value: string) => {
          saved.push(value);
          return new Promise<boolean>((resolve) => { resolveSave = resolve; });
        },
      });
    });
    cleanups.push(root);
    runtime.flushSync();

    await controller.saveEdit();
    expect(saved).toEqual([]);
    expect(controller.saving).toBe(false);

    text.value = 'texto editado';
    runtime.flushSync();
    const first = controller.saveEdit();
    expect(saved).toEqual(['texto editado']);
    expect(controller.saving).toBe(true);
    await controller.saveEdit();
    expect(saved).toEqual(['texto editado']);
    expect(controller.saving).toBe(true);
    resolveSave!(true);
    await first;
    expect(controller.saving).toBe(false);

    const second = controller.saveEdit();
    expect(saved).toEqual(['texto editado', 'texto editado']);
    resolveSave!(true);
    await second;
    expect(controller.saving).toBe(false);
  });

  test('wa-draft-restored rellena solo en vacío y sin editar; el listener no se duplica y se limpia', async () => {
    const fakeWindow = new FakeWindow();
    Object.defineProperty(globalThis, 'window', { value: fakeWindow, configurable: true, writable: true });
    const text = runtime.box('');
    const editing = runtime.box<Message | null>(null);
    let draft = 'recuperado';
    const writes: string[] = [];
    let autosizes = 0;
    const root = runtime.effectRoot(() => {
      modules.editing.watchDraftRestore({
        getText: () => text.value,
        isEditing: () => !!editing.value,
        getDraft: () => draft,
        setText: (value: string) => { writes.push(value); text.value = value; },
        autosize: () => { autosizes += 1; },
      });
    });
    cleanups.push(root);
    runtime.flushSync();
    expect(fakeWindow.addCount).toBe(1);
    expect((fakeWindow.listeners.get('wa-draft-restored') ?? new Set()).size).toBe(1);

    text.value = 'algo';
    runtime.flushSync();
    expect(fakeWindow.addCount).toBe(1);

    text.value = '';
    runtime.flushSync();
    editing.value = message({ id: 'm1', text: 'editando' });
    runtime.flushSync();
    await settleComposer(runtime.flushSync);
    text.value = '';
    runtime.flushSync();
    fakeWindow.dispatchEvent(new Event('wa-draft-restored'));
    expect(writes).toEqual([]);

    editing.value = null;
    runtime.flushSync();
    await settleComposer(runtime.flushSync);
    fakeWindow.dispatchEvent(new Event('wa-draft-restored'));
    expect(writes).toEqual(['recuperado']);
    expect(text.value).toBe('recuperado');
    await settleComposer(runtime.flushSync);
    expect(autosizes).toBe(1);

    draft = 'otro';
    fakeWindow.dispatchEvent(new Event('wa-draft-restored'));
    expect(writes).toEqual(['recuperado']);

    root();
    runtime.flushSync();
    expect(fakeWindow.removeCount).toBe(1);
    expect((fakeWindow.listeners.get('wa-draft-restored') ?? new Set()).size).toBe(0);
    text.value = '';
    fakeWindow.dispatchEvent(new Event('wa-draft-restored'));
    expect(writes).toEqual(['recuperado']);
  });
});
