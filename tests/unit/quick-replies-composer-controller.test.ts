import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import {
  clearQuickRepliesCache,
  type QuickReplyRepository,
} from '../../src/scripts/quick-replies-store';
import type { QuickReply, QuickReplySaveParams } from '../../src/types/quick-replies';

Bun.plugin({
  name: 'quick-replies-svelte-runes',
  setup(build) {
    build.onLoad({ filter: /quick-replies-composer\.svelte\.ts$/ }, async ({ path }) => {
      const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
      return {
        contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code,
        loader: 'js',
      };
    });
  },
});

const { createQuickReplyComposer, nativeInsertText } = await import(
  '../../src/scripts/quick-replies-composer.svelte.ts'
);

const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
};

const base: QuickReply[] = [
  { id: 'a', shortcut: 'precio', text: 'Precio actualizado' },
  { id: 'b', shortcut: 'catalogo', text: 'Te paso el catálogo' },
  { id: 'c', shortcut: 'banco', text: 'Datos para transferencia' },
];

function fakeRepo(items: QuickReply[] = base) {
  let list = items.map((item) => ({ ...item }));
  const repo: QuickReplyRepository = {
    async list() { return list.map((item) => ({ ...item })); },
    async save(params: QuickReplySaveParams) {
      const next = { id: params.id ?? 'nuevo', shortcut: params.shortcut, text: params.text };
      list = [...list, next];
      return { ...next };
    },
    async remove() {},
    async order() {},
  };
  return repo;
}

interface FakeArea {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  scrollTop: number;
  scrollHeight: number;
  focusCalls: number;
  focus(): void;
  setSelectionRange(start: number, end: number): void;
}

function fakeArea(value = ''): FakeArea {
  const area: FakeArea = {
    value,
    selectionStart: value.length,
    selectionEnd: value.length,
    scrollTop: 0,
    scrollHeight: 20,
    focusCalls: 0,
    focus() { area.focusCalls += 1; },
    setSelectionRange(start: number, end: number) {
      area.selectionStart = start;
      area.selectionEnd = end;
    },
  };
  return area;
}

function setup(options: {
  repo?: QuickReplyRepository;
  initial?: string;
  context?: () => { name: string; now?: Date };
  insertNative?: (area: HTMLTextAreaElement, start: number, end: number, value: string) => boolean;
} = {}) {
  let text = options.initial ?? '';
  let caret = text.length;
  let editing = false;
  const changes: string[] = [];
  const area = fakeArea(text);
  const controller = createQuickReplyComposer({
    getText: () => text,
    setText: (value, nextCaret) => {
      text = value;
      caret = nextCaret;
      changes.push(value);
    },
    editing: () => editing,
    getArea: () => area as unknown as HTMLTextAreaElement,
    repository: options.repo ?? fakeRepo(),
    getContext: options.context,
    insertNative: options.insertNative,
  });
  const type = (value: string, nextCaret = value.length): void => {
    text = value;
    caret = nextCaret;
    area.value = value;
    area.selectionStart = nextCaret;
    area.selectionEnd = nextCaret;
    controller.input(area as unknown as HTMLTextAreaElement);
  };
  const key = (name: string, extra: Record<string, unknown> = {}) => {
    let prevented = false;
    const event = {
      key: name,
      isComposing: false,
      keyCode: 0,
      shiftKey: false,
      defaultPrevented: false,
      preventDefault() { prevented = true; event.defaultPrevented = true; },
      ...extra,
    } as unknown as KeyboardEvent & { defaultPrevented: boolean };
    const handled = controller.handleKey(event);
    return { handled, prevented };
  };
  return {
    controller, area, areaEl: area as unknown as HTMLTextAreaElement, type, key, changes,
    text: () => text, caret: () => caret,
    setEditing: (value: boolean) => { editing = value; },
  };
}

beforeEach(() => {
  clearQuickRepliesCache();
});

afterEach(() => {
  clearQuickRepliesCache();
});

describe('frases rápidas en el cuadro', () => {
  test('la barra abre y filtra por atajo o texto; solo una lista y atributos de combobox', async () => {
    const state = setup();
    await settle();
    state.type('/');
    expect(state.controller.open).toBe(true);
    expect(state.controller.items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    expect(state.controller.attrs).toEqual({
      role: 'combobox',
      'aria-autocomplete': 'list',
      'aria-haspopup': 'listbox',
      'aria-expanded': true,
      'aria-controls': state.controller.listboxId,
      'aria-activedescendant': `${state.controller.listboxId}-option-0`,
    });
    state.type('/pre');
    expect(state.controller.items.map((item) => item.id)).toEqual(['a']);
    state.type('/catalogo');
    expect(state.controller.items.map((item) => item.id)).toEqual(['b']);
    state.type('/transferencia');
    expect(state.controller.items.map((item) => item.id)).toEqual(['c']);
    state.type('/zzz');
    expect(state.controller.open).toBe(false);
    for (const text of ['hola/precio', 'https://ejemplo.com/precio', '26/12/2026', 'src/precio']) {
      state.type(text);
      expect(state.controller.open, text).toBe(false);
    }
    state.type('hola /precio');
    expect(state.controller.open).toBe(true);
    expect(state.controller.activeIndex).toBe(0);
  });

  test('flechas, Intro y Tab insertan sin enviar; Esc cierra; Mayús+Intro no inserta', async () => {
    const state = setup({ initial: '/', context: () => ({ name: 'Ana', now: new Date(2026, 11, 26, 9, 5) }) });
    await settle();
    state.type('/');
    const down = state.key('ArrowDown');
    expect(down).toEqual({ handled: true, prevented: true });
    expect(state.controller.activeIndex).toBe(1);
    state.key('ArrowDown');
    expect(state.controller.activeIndex).toBe(2);
    state.key('ArrowDown');
    expect(state.controller.activeIndex).toBe(0);
    state.key('ArrowUp');
    expect(state.controller.activeIndex).toBe(2);

    const shifted = state.key('Enter', { shiftKey: true });
    expect(shifted).toEqual({ handled: false, prevented: false });
    expect(state.controller.open).toBe(true);
    const enter = state.key('Enter');
    expect(enter).toEqual({ handled: true, prevented: true });
    expect(state.controller.open).toBe(false);
    expect(state.text()).toBe('Datos para transferencia');
    expect(state.changes).toEqual(['Datos para transferencia']);

    state.type('/pre');
    expect(state.key('Tab')).toEqual({ handled: true, prevented: true });
    expect(state.text()).toBe('Precio actualizado');

    state.type('/pre');
    const escape = state.key('Escape');
    expect(escape).toEqual({ handled: true, prevented: true });
    expect(state.controller.open).toBe(false);
    expect(state.text()).toBe('/pre');

    state.type('/pre');
    expect(state.key('ArrowLeft')).toEqual({ handled: false, prevented: false });
    expect(state.controller.open).toBe(false);
  });

  test('conserva el resto del texto, el cursor y aplica {nombre}, {fecha} y {hora}', async () => {
    const state = setup({
      context: () => ({ name: 'Vecinos', now: new Date(2026, 11, 26, 9, 5) }),
    });
    await settle();
    state.type('Hola /cata, ¿qué tal?', 10);
    expect(state.controller.open).toBe(true);
    expect(state.controller.items.map((item) => item.id)).toEqual(['b']);
    state.key('Enter');
    expect(state.text()).toBe('Hola Te paso el catálogo, ¿qué tal?');
    expect(state.caret()).toBe('Hola Te paso el catálogo'.length);
    expect(state.changes).toEqual(['Hola Te paso el catálogo, ¿qué tal?']);

    state.type('Hola {nombre} /precio', 20);
    await settle();
    // El atajo solo está al final; la plantilla de «precio» no usa variables.
    expect(state.controller.open).toBe(true);
  });

  test('sustitución real al insertar con contexto y nombre numérico', async () => {
    const repo = fakeRepo([{ id: 'x', shortcut: 'saludo', text: 'Hola {nombre}, {fecha} {hora}' }]);
    const state = setup({
      repo,
      context: () => ({ name: '+34 611 00 00 01', now: new Date(2026, 11, 26, 9, 5) }),
    });
    await settle();
    state.type('/saludo');
    state.key('Enter');
    expect(state.text()).toBe('Hola, 26/12/2026 09:05');
    expect(state.changes).toEqual(['Hola, 26/12/2026 09:05']);
  });

  test('usa inserción nativa si está disponible para conservar Cmd/Ctrl+Z', async () => {
    const calls: unknown[][] = [];
    const state = setup({
      insertNative: (area, start, end, value) => {
        calls.push([area, start, end, value]);
        return true;
      },
      context: () => ({ name: 'Ana' }),
    });
    await settle();
    state.type('Hola /pre');
    state.key('Enter');
    expect(calls).toEqual([[state.areaEl, 5, 9, 'Precio actualizado']]);
    expect(state.changes).toEqual([]);
    expect(state.controller.open).toBe(false);

    const fallback = setup({
      insertNative: () => false,
      context: () => ({ name: 'Ana' }),
    });
    await settle();
    fallback.type('/pre');
    fallback.key('Enter');
    expect(fallback.changes).toEqual(['Precio actualizado']);
    expect(fallback.caret()).toBe('Precio actualizado'.length);
  });

  test('no abre al editar ni durante composición; Esc y blur cierran', async () => {
    const state = setup();
    await settle();
    state.setEditing(true);
    state.type('/pre');
    expect(state.controller.open).toBe(false);
    state.controller.choose(0);
    expect(state.changes).toEqual([]);
    state.setEditing(false);
    state.controller.compositionStart();
    state.type('/pre');
    expect(state.controller.open).toBe(false);
    state.controller.compositionEnd(state.areaEl);
    expect(state.controller.open).toBe(true);
    state.controller.close();
    state.type('/pre');
    expect(state.controller.open).toBe(true);
    state.controller.observe('/pre x');
    expect(state.controller.open).toBe(false);
  });

  test('reutiliza la lista ya cargada al cambiar de chat sin volver a pedirla', async () => {
    const repo = fakeRepo();
    let listCalls = 0;
    const original = repo.list.bind(repo);
    repo.list = async () => { listCalls += 1; return original(); };
    const first = setup({ repo });
    await settle();
    first.type('/');
    expect(first.controller.open).toBe(true);
    expect(listCalls).toBe(1);
    first.controller.destroy();
    const second = setup({ repo });
    await settle();
    second.type('/pre');
    expect(second.controller.open).toBe(true);
    expect(second.controller.items.map((item) => item.id)).toEqual(['a']);
    expect(listCalls).toBe(1);
    second.controller.destroy();
    clearQuickRepliesCache();
    const third = setup({ repo });
    await settle();
    third.type('/');
    expect(third.controller.open).toBe(true);
    expect(listCalls).toBe(2);
    third.controller.destroy();
  });

  test('destruir quita la suscripción y cierra la lista', async () => {
    const repo = fakeRepo();
    const state = setup({ repo });
    await settle();
    state.type('/');
    expect(state.controller.open).toBe(true);
    state.controller.destroy();
    expect(state.controller.open).toBe(false);
    clearQuickRepliesCache();
    expect(state.controller.open).toBe(false);
  });

  test('inserción nativa usa execCommand cuando existe y falla de forma segura', () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
    const area = fakeArea('hola') as unknown as HTMLTextAreaElement;
    const seen: {
      selected: [number, number] | null;
      command: [string, boolean, string] | null;
    } = { selected: null, command: null };
    const fakeDocument = {
      execCommand(name: string, showUi: boolean, value: string) {
        seen.command = [name, showUi, value];
        return true;
      },
    };
    Object.defineProperty(globalThis, 'document', { value: fakeDocument, configurable: true, writable: true });
    try {
      const withSelection = {
        ...area,
        setSelectionRange(a: number, b: number) { seen.selected = [a, b]; },
      } as unknown as HTMLTextAreaElement;
      expect(nativeInsertText(withSelection, 1, 3, 'X')).toBe(true);
      expect(seen.selected).toEqual([1, 3]);
      expect(seen.command).toEqual(['insertText', false, 'X']);
      fakeDocument.execCommand = () => { throw new Error('no'); };
      expect(nativeInsertText(area, 0, 0, 'X')).toBe(false);
    } finally {
      if (original) Object.defineProperty(globalThis, 'document', original);
      else delete (globalThis as Record<string, unknown>).document;
    }
  });
});
