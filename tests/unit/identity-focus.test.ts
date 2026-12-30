/** Al terminar de aplicar un cambio, el foco vuelve al botón que lo lanzó. */
import { describe, expect, test } from 'bun:test';
import type { AppIdentity } from '../../src/types/identity';
import type { IdentityApi } from '../../src/scripts/identity-logic';

const PNG = [137, 80, 78, 71];

function view(icon: string, extra: Partial<AppIdentity> = {}): AppIdentity {
  return { name: 'KiubApp', defaultName: 'KiubApp', icon, customIcon: null, customized: icon !== 'k-globo', ...extra };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

class FocusElement {
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  listeners: Record<string, ((event?: any) => void)[]> = {};
  hidden = false;
  textContent = '';
  value = '';
  src = '';
  id: string;
  private disabledValue = false;
  doc: FakeDoc | null = null;
  constructor(id = '') { this.id = id; }
  get disabled(): boolean { return this.disabledValue; }
  set disabled(value: boolean) {
    this.disabledValue = value;
    if (value && this.doc?.activeElement === this) this.doc.activeElement = null;
  }
  setAttribute(name: string, value: string) { this.attrs[name] = String(value); }
  getAttribute(name: string) { return this.attrs[name] ?? null; }
  removeAttribute(name: string) { delete this.attrs[name]; }
  addEventListener(name: string, fn: (event?: any) => void) { (this.listeners[name] ??= []).push(fn); }
  click() { if (!this.disabled) this.fire('click'); }
  submit() { this.fire('submit'); }
  fire(name: string) { for (const fn of this.listeners[name] ?? []) fn({ preventDefault() {} }); }
  focus() { if (!this.disabled && this.doc) this.doc.activeElement = this; }
  blur() { if (this.doc?.activeElement === this) this.doc.activeElement = null; }
}

class FakeDoc {
  title = '';
  activeElement: FocusElement | null = null;
  body = new FocusElement('body');
  byId = new Map<string, FocusElement>();
  options: FocusElement[] = [];
  add(id: string) { const element = new FocusElement(id); element.doc = this; this.byId.set(id, element); return element; }
  getElementById(id: string) { return this.byId.get(id) ?? null; }
  querySelectorAll(selector: string) { return selector === '[data-identity-icon]' ? this.options : []; }
}

function fakeDocument() {
  const doc = new FakeDoc();
  doc.activeElement = doc.body;
  for (const id of ['identity-form', 'identity-name', 'identity-icons', 'identity-pick',
    'identity-reset', 'identity-save', 'identity-message', 'identity-status', 'identity-custom']) {
    doc.add(id);
  }
  doc.options = ['k-globo', 'voz'].map((id) => {
    const button = doc.add('');
    button.dataset.identityIcon = id;
    return button;
  });
  return doc;
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('pantalla de icono: foco al terminar', () => {
  test('el botón pulsado recupera el foco cuando acaba la petición', async () => {
    const { setupIdentity } = await import('../../src/scripts/identity');
    const doc = fakeDocument();
    const pending = deferred<AppIdentity>();
    const api: IdentityApi = {
      get: async () => view('k-globo'),
      setName: async () => view('k-globo'),
      setIcon: () => pending.promise,
      pickIcon: async () => view('custom', { customIcon: PNG }),
      reset: async () => view('k-globo'),
      onChanged: async () => () => undefined,
    };
    const model = setupIdentity(doc as unknown as Document, api);
    await flush();
    const voz = doc.options.find((button) => button.dataset.identityIcon === 'voz')!;
    voz.focus();
    expect(doc.activeElement).toBe(voz);
    voz.click();
    expect(model.snapshot().busy).toBe(true);
    expect(doc.activeElement).toBeNull();
    pending.resolve(view('voz'));
    await flush();
    expect(model.snapshot().busy).toBe(false);
    expect(doc.activeElement).toBe(voz);
  });

  test('restaurar devuelve el foco al botón Restaurar sin quedarse en el nombre', async () => {
    const { setupIdentity } = await import('../../src/scripts/identity');
    const doc = fakeDocument();
    const pending = deferred<AppIdentity>();
    const api: IdentityApi = {
      get: async () => view('custom', { customIcon: PNG }),
      setName: async () => view('k-globo'),
      setIcon: async () => view('voz'),
      pickIcon: async () => view('custom', { customIcon: PNG }),
      reset: () => pending.promise,
      onChanged: async () => () => undefined,
    };
    setupIdentity(doc as unknown as Document, api);
    await flush();
    const reset = doc.byId.get('identity-reset')!;
    reset.focus();
    reset.click();
    expect(doc.activeElement).toBeNull();
    pending.resolve(view('k-globo'));
    await flush();
    expect(doc.activeElement).toBe(reset);
  });
});
