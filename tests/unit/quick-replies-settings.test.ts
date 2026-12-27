import { describe, expect, test } from 'bun:test';
import {
  setupQuickRepliesSettings,
  type QuickRepliesSettingsController,
} from '../../src/scripts/quick-replies-settings';
import {
  clearQuickRepliesCache,
  type QuickReplyRepository,
} from '../../src/scripts/quick-replies-store';
import type { QuickReply, QuickReplySaveParams } from '../../src/types/quick-replies';

type Listener = (event: Record<string, unknown>) => void;

class FakeElement {
  tag: string;
  id = '';
  className = '';
  textContent = '';
  hidden = false;
  disabled = false;
  type = '';
  value = '';
  open = false;
  children: FakeElement[] = [];
  attributes = new Map<string, string>();
  listeners = new Map<string, Set<Listener>>();
  focusCalls = 0;
  selectCalls = 0;

  constructor(tag: string, id = '') {
    this.tag = tag;
    this.id = id;
    if (id) this.attributes.set('id', id);
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'id') this.id = value;
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }
  append(...nodes: FakeElement[]): void {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: FakeElement[]): void {
    this.children = [...nodes];
  }
  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }
  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
  focus(): void {
    this.focusCalls += 1;
  }
  select(): void {
    this.selectCalls += 1;
  }
  showModal(): void {
    this.open = true;
  }
  close(): void {
    this.open = false;
  }
  all(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.all()]);
  }
  querySelector(selector: string): FakeElement | null {
    const action = /data-quick-action="([^"]+)"/.exec(selector)?.[1];
    const id = /data-quick-id="([^"]+)"/.exec(selector)?.[1];
    if (!action || !id) return null;
    return this.all().find(
      (node) => node.getAttribute('data-quick-action') === action && node.getAttribute('data-quick-id') === id,
    ) ?? null;
  }
}

class FakeDocument {
  elements = new Map<string, FakeElement>();
  createElement(tag: string): FakeElement {
    return new FakeElement(tag);
  }
  getElementById(id: string): FakeElement | null {
    return this.elements.get(id) ?? null;
  }
  add(tag: string, id: string): FakeElement {
    const element = new FakeElement(tag, id);
    this.elements.set(id, element);
    return element;
  }
}

function makeDoc() {
  const doc = new FakeDocument();
  return {
    doc,
    form: doc.add('form', 'quick-reply-form'),
    shortcut: doc.add('input', 'quick-reply-shortcut'),
    text: doc.add('textarea', 'quick-reply-text'),
    submit: doc.add('button', 'quick-reply-submit'),
    cancelEdit: doc.add('button', 'quick-reply-cancel-edit'),
    status: doc.add('p', 'quick-reply-status'),
    count: doc.add('span', 'quick-reply-count'),
    list: doc.add('ul', 'quick-replies-list'),
    empty: doc.add('p', 'quick-replies-empty'),
    dialog: doc.add('dialog', 'quick-reply-delete-dialog'),
    deleteText: Object.assign(doc.add('p', 'quick-reply-delete-text'), {
      attributes: new Map([['data-private', '']]),
    }),
    deleteCancel: doc.add('button', 'quick-reply-delete-cancel'),
    deleteConfirm: doc.add('button', 'quick-reply-delete-confirm'),
  };
}

function fakeRepo(initial: QuickReply[]) {
  let items = initial.map((item) => ({ ...item }));
  const calls = { list: 0, save: [] as QuickReplySaveParams[], remove: [] as string[], order: [] as string[][] };
  let failSave: string | null = null;
  let failList = false;
  const repo: QuickReplyRepository = {
    async list() {
      calls.list += 1;
      if (failList) throw new Error('lista');
      return items.map((item) => ({ ...item }));
    },
    async save(params) {
      calls.save.push({ ...params });
      if (failSave) throw new Error(failSave);
      const next = { id: params.id ?? `id-${items.length + 1}`, shortcut: params.shortcut, text: params.text };
      const index = items.findIndex((item) => item.id === next.id);
      items = index >= 0 ? items.map((item, pos) => (pos === index ? next : item)) : [...items, next];
      return { ...next };
    },
    async remove(id) {
      calls.remove.push(id);
      items = items.filter((item) => item.id !== id);
    },
    async order(ids) {
      calls.order.push([...ids]);
      const map = new Map(items.map((item) => [item.id, item]));
      items = ids.map((id) => map.get(id)!).map((item) => ({ ...item }));
    },
  };
  return {
    repo, calls, items: () => items,
    setFailSave(value: boolean | string) {
      failSave = value === true ? 'guardar' : value === false ? null : value;
    },
    setFailList(value: boolean) { failList = value; },
  };
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i += 1) await Promise.resolve();
};

const base: QuickReply[] = [
  { id: 'a', shortcut: 'precio', text: 'Precio actualizado' },
  { id: 'b', shortcut: 'horario', text: 'Lunes a viernes\n09:00 a 18:00' },
];

function dispatch(win: EventTarget, type: string, detail: Record<string, unknown>): void {
  const event = new Event(type) as Event & { detail: unknown };
  Object.defineProperty(event, 'detail', { value: detail });
  win.dispatchEvent(event);
}

function setup(initial: QuickReply[] = base) {
  clearQuickRepliesCache();
  const elements = makeDoc();
  const fake = fakeRepo(initial);
  const win = new EventTarget();
  const controller = setupQuickRepliesSettings({
    repository: fake.repo,
    doc: elements.doc as unknown as Document,
    win: win as unknown as Window,
  });
  return { elements, fake, win, controller };
}

const stop = (controller: QuickRepliesSettingsController): void => {
  controller.dispose();
  clearQuickRepliesCache();
};

describe('Ajustes > Chats > Frases rápidas', () => {
  test('carga la lista, marca los textos como privados y crea frases con validación', async () => {
    const { elements, fake, controller } = setup();
    expect(elements.empty.textContent).toBe('Cargando frases rápidas…');
    await controller.refresh();
    expect(fake.calls.list).toBe(1);
    expect(elements.list.children).toHaveLength(2);
    expect(elements.empty.hidden).toBe(true);
    const firstRow = elements.list.children[0]!;
    const marked = firstRow.all().filter((node) => node.getAttribute('data-private') !== null);
    expect(marked.map((node) => node.textContent)).toEqual(['/precio', 'Precio actualizado']);

    elements.shortcut.value = '/PRECIO';
    elements.text.value = 'Otra';
    elements.form.dispatch('submit', { preventDefault() {} });
    await settle();
    expect(fake.calls.save).toEqual([]);
    expect(elements.status.textContent).toBe('Ya existe una frase con ese atajo.');
    expect(elements.status.className).toContain('text-error');

    elements.shortcut.value = 'con espacio';
    elements.form.dispatch('submit', { preventDefault() {} });
    expect(fake.calls.save).toEqual([]);
    expect(elements.status.textContent).toContain('letras');

    elements.shortcut.value = 'nueva';
    elements.text.value = '   ';
    elements.form.dispatch('submit', { preventDefault() {} });
    expect(fake.calls.save).toEqual([]);
    expect(elements.status.textContent).toBe('Escribe el texto de la frase.');

    elements.text.value = '😊'.repeat(4001);
    elements.form.dispatch('submit', { preventDefault() {} });
    expect(fake.calls.save).toEqual([]);
    expect(elements.status.textContent).toBe('El texto no puede superar los 4.000 caracteres.');

    elements.shortcut.value = ' /horario2 ';
    elements.text.value = 'Atendemos de lunes a viernes\nCon cita previa';
    elements.form.dispatch('submit', { preventDefault() {} });
    await settle();
    expect(fake.calls.save).toEqual([
      { id: undefined, shortcut: 'horario2', text: 'Atendemos de lunes a viernes\nCon cita previa' },
    ]);
    expect(elements.list.children).toHaveLength(3);
    expect(elements.status.textContent).toBe('Frase rápida guardada.');
    expect(elements.shortcut.value).toBe('');
    expect(elements.text.value).toBe('');
    expect(elements.count.textContent).toBe('0/4000');
    stop(controller);
  });

  test('edita sin duplicarse a sí misma y cancela la edición', async () => {
    const { elements, fake, controller } = setup();
    await controller.refresh();
    const edit = elements.list.children[0]!.all().find((node) => node.getAttribute('data-quick-action') === 'edit')!;
    edit.dispatch('click', {});
    expect(elements.shortcut.value).toBe('precio');
    expect(elements.text.value).toBe('Precio actualizado');
    expect(elements.submit.textContent).toBe('Guardar cambios');
    expect(elements.cancelEdit.hidden).toBe(false);
    expect(elements.shortcut.focusCalls).toBe(1);

    elements.text.value = 'Precio nuevo';
    elements.form.dispatch('submit', { preventDefault() {} });
    await settle();
    expect(fake.calls.save).toEqual([{ id: 'a', shortcut: 'precio', text: 'Precio nuevo' }]);
    expect(fake.items()[0]!.text).toBe('Precio nuevo');
    expect(elements.submit.textContent).toBe('Añadir frase');
    expect(elements.cancelEdit.hidden).toBe(true);

    elements.list.children[1]!.all().find((node) => node.getAttribute('data-quick-action') === 'edit')!.dispatch('click', {});
    elements.cancelEdit.dispatch('click', {});
    expect(elements.shortcut.value).toBe('');
    expect(elements.cancelEdit.hidden).toBe(true);
    stop(controller);
  });

  test('ordena con Subir/Bajar y rechaza el extremo', async () => {
    const { elements, fake, controller } = setup();
    await controller.refresh();
    const firstRow = elements.list.children[0]!;
    const firstUp = firstRow.all().find((node) => node.getAttribute('data-quick-action') === 'up')!;
    expect(firstUp.disabled).toBe(true);
    const firstDown = firstRow.all().find((node) => node.getAttribute('data-quick-action') === 'down')!;
    firstDown.dispatch('click', {});
    await settle();
    expect(fake.calls.order).toEqual([['b', 'a']]);
    expect(fake.items().map((item) => item.id)).toEqual(['b', 'a']);
    const newFirst = elements.list.children[0]!;
    const slash = newFirst.all().find((node) => node.getAttribute('data-private') !== null);
    expect(slash?.textContent).toBe('/horario');
    const movedRow = elements.list.children[1]!;
    expect(movedRow.getAttribute('data-quick-id')).toBe('a');
    const refocus = movedRow.all().find((node) => node.getAttribute('data-quick-action') === 'up')!;
    expect(refocus.disabled).toBe(false);
    expect(refocus.focusCalls).toBe(1);
    stop(controller);
  });

  test('borrar pide confirmación, cancelar no borra y confirmar quita la frase', async () => {
    const { elements, fake, controller } = setup();
    await controller.refresh();
    const askDelete = () => elements.list.children[0]!
      .all().find((node) => node.getAttribute('data-quick-action') === 'delete')!;
    askDelete().dispatch('click', {});
    expect(elements.dialog.open).toBe(true);
    expect(elements.deleteText.textContent).toContain('/precio');
    expect(elements.deleteText.getAttribute('data-private')).toBe('');
    expect(elements.deleteCancel.focusCalls).toBe(1);

    elements.deleteCancel.dispatch('click', {});
    expect(elements.dialog.open).toBe(false);
    expect(fake.calls.remove).toEqual([]);

    askDelete().dispatch('click', {});
    elements.deleteConfirm.dispatch('click', {});
    await settle();
    expect(fake.calls.remove).toEqual(['a']);
    expect(elements.dialog.open).toBe(false);
    expect(elements.list.children).toHaveLength(1);
    expect(elements.status.textContent).toBe('Frase rápida borrada.');
    stop(controller);
  });

  test('el máximo de 200 frases y los errores no filtran contenido', async () => {
    const many: QuickReply[] = Array.from({ length: 200 }, (_, i) => ({
      id: `id-${i}`,
      shortcut: `atajo${i}`,
      text: `Texto ${i}`,
    }));
    const { elements, fake, controller } = setup(many);
    await controller.refresh();
    elements.shortcut.value = 'otra';
    elements.text.value = 'No cabe';
    elements.form.dispatch('submit', { preventDefault() {} });
    expect(fake.calls.save).toEqual([]);
    expect(elements.status.textContent).toContain('200');
    stop(controller);

    const second = setup();
    await second.controller.refresh();
    second.fake.setFailSave(true);
    second.elements.shortcut.value = 'secreta';
    second.elements.text.value = 'SECRETO-BANCARIO';
    second.elements.form.dispatch('submit', { preventDefault() {} });
    await settle();
    expect(second.elements.status.textContent).toBe('No se pudo guardar la frase rápida.');
    expect(second.elements.status.textContent).not.toContain('SECRETO');

    second.fake.setFailSave('Entrada inválida: No queda espacio para más frases. Borra o acorta alguna.');
    second.elements.shortcut.value = 'llena';
    second.elements.text.value = 'Texto';
    second.elements.form.dispatch('submit', { preventDefault() {} });
    await settle();
    expect(second.elements.status.textContent).toBe(
      'No queda espacio para más frases. Borra o acorta alguna.',
    );

    second.fake.setFailSave(false);
    second.fake.setFailList(true);
    await second.controller.refresh();
    expect(second.elements.status.textContent).toBe('No se pudieron cargar las frases rápidas.');
    stop(second.controller);
  });

  test('bloquear o cerrar sesión borra la lista y el formulario de la pantalla', async () => {
    const { elements, fake, win, controller } = setup();
    await controller.refresh();
    elements.shortcut.value = 'borrador';
    elements.text.value = 'texto escrito';
    elements.dialog.showModal();
    dispatch(win, 'shell-lock-changed', { locked: true });
    expect(elements.list.children).toEqual([]);
    expect(elements.shortcut.value).toBe('');
    expect(elements.text.value).toBe('');
    expect(elements.dialog.open).toBe(false);
    expect(elements.empty.hidden).toBe(false);
    expect(elements.empty.textContent).toBe('Cargando frases rápidas…');
    const listCalls = fake.calls.list;
    dispatch(win, 'shell-lock-changed', { locked: false });
    await settle();
    expect(fake.calls.list).toBe(listCalls);

    await controller.refresh();
    expect(elements.list.children).toHaveLength(2);
    dispatch(win, 'wa-state-change', { state: 'logged_out' });
    expect(elements.list.children).toEqual([]);
    stop(controller);
  });
});
