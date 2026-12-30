import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  CONFIRM_MS,
  CUSTOM_ICON,
  createIdentityModel,
  hasCustomIcon,
  type IdentityApi,
  type IdentityModel,
} from '../../src/scripts/identity-logic';
import type { AppIdentity } from '../../src/types/identity';

const root = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');

const PNG = [137, 80, 78, 71];

function view(icon: string, extra: Partial<AppIdentity> = {}): AppIdentity {
  return {
    name: 'KiubApp',
    defaultName: 'KiubApp',
    icon,
    customIcon: null,
    customized: icon !== 'k-globo',
    ...extra,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function manualTimers() {
  let next = 1;
  const scheduled = new Map<number, { fn: () => void; ms: number }>();
  return {
    scheduled,
    setTimer(fn: () => void, ms: number) {
      const id = next++;
      scheduled.set(id, { fn, ms });
      return id;
    },
    clearTimer(id: unknown) {
      scheduled.delete(id as number);
    },
    runAll() {
      for (const [id, item] of [...scheduled]) {
        scheduled.delete(id);
        item.fn();
      }
    },
  };
}

function fakeApi(initial: AppIdentity) {
  const calls: { call: string; arg?: string }[] = [];
  let changed: ((identity: AppIdentity) => void) | null = null;
  const api: IdentityApi = {
    get: async () => initial,
    setName: async (name) => {
      calls.push({ call: 'name', arg: name });
      return view('k-globo', { name });
    },
    setIcon: async (icon) => {
      calls.push({ call: 'icon', arg: icon });
      return view(icon, { customIcon: initial.customIcon });
    },
    pickIcon: async () => {
      calls.push({ call: 'pick' });
      return view('custom', { customIcon: PNG });
    },
    reset: async () => {
      calls.push({ call: 'reset' });
      return view('k-globo');
    },
    onChanged: async (handler) => {
      changed = handler;
      return () => undefined;
    },
  };
  return { api, calls, emit: (identity: AppIdentity) => changed?.(identity) };
}

class FakeElement {
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  listeners: Record<string, ((event?: any) => void)[]> = {};
  disabled = false;
  hidden = false;
  textContent = '';
  value = '';
  src = '';
  id: string;
  constructor(id = '') {
    this.id = id;
  }
  setAttribute(name: string, value: string) {
    this.attrs[name] = String(value);
  }
  getAttribute(name: string) {
    return this.attrs[name] ?? null;
  }
  removeAttribute(name: string) {
    delete this.attrs[name];
  }
  addEventListener(name: string, fn: (event?: any) => void) {
    (this.listeners[name] ??= []).push(fn);
  }
  click() {
    if (this.disabled) return;
    this.fire('click');
  }
  submit() {
    this.fire('submit');
  }
  fire(name: string) {
    for (const fn of this.listeners[name] ?? []) fn({ preventDefault() {} });
  }
  focus() {}
  blur() {}
}

function fakeDocument() {
  const byId = new Map<string, FakeElement>();
  const add = (id: string, element = new FakeElement(id)) => {
    element.id = id;
    byId.set(id, element);
    return element;
  };
  const form = add('identity-form');
  const name = add('identity-name');
  const icons = add('identity-icons');
  const pick = add('identity-pick');
  const reset = add('identity-reset');
  const save = add('identity-save');
  const error = add('identity-message');
  const status = add('identity-status');
  const custom = add('identity-custom');
  const options = ['k-globo', 'quiubo', 'voz', CUSTOM_ICON].map((id) => {
    const button = new FakeElement();
    button.dataset.identityIcon = id;
    button.setAttribute('aria-pressed', id === 'k-globo' ? 'true' : 'false');
    if (id === CUSTOM_ICON) {
      button.hidden = true;
      button.disabled = true;
    }
    return button;
  });
  const doc = {
    title: '',
    activeElement: null as unknown,
    getElementById: (id: string) => byId.get(id) ?? null,
    querySelectorAll: (selector: string) => {
      if (selector === '[data-identity-icon]') return options;
      return [];
    },
  };
  return { doc, form, name, icons, pick, reset, save, error, status, custom, options };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe('pantalla de icono: estado y carreras', () => {
  test('dos clics seguidos: el segundo se ignora mientras se aplica el primero', async () => {
    const pending = deferred<AppIdentity>();
    const calls: string[] = [];
    const api: IdentityApi = {
      get: async () => view('k-globo'),
      setName: async () => view('k-globo'),
      setIcon: (icon) => {
        calls.push(icon);
        return pending.promise;
      },
      pickIcon: async () => view('custom', { customIcon: PNG }),
      reset: async () => view('k-globo'),
      onChanged: async () => () => undefined,
    };
    const model = createIdentityModel(api);
    model.hydrate(view('k-globo'));
    const first = model.chooseIcon('voz');
    expect(model.snapshot().busy).toBe(true);
    expect(await model.chooseIcon('cruce')).toBe(false);
    expect(calls).toEqual(['voz']);
    pending.resolve(view('voz'));
    expect(await first).toBe(true);
    expect(model.snapshot()).toMatchObject({ busy: false, identity: view('voz'), error: '' });
  });

  test('la respuesta tardía no pisa un estado más nuevo llegado del backend', async () => {
    const pending = deferred<AppIdentity>();
    const api: IdentityApi = {
      get: async () => view('k-globo'),
      setName: async () => view('k-globo'),
      setIcon: () => pending.promise,
      pickIcon: async () => view('custom', { customIcon: PNG }),
      reset: async () => view('k-globo'),
      onChanged: async () => () => undefined,
    };
    const model = createIdentityModel(api);
    model.hydrate(view('k-globo'));
    const inFlight = model.chooseIcon('voz');
    model.receive(view('cruce'));
    expect(model.snapshot().identity?.icon).toBe('cruce');
    pending.resolve(view('voz'));
    await inFlight;
    expect(model.snapshot()).toMatchObject({ busy: false, identity: view('cruce') });
  });

  test('volver a Tu imagen usa el icono propio guardado sin abrir el diálogo', async () => {
    const pending = deferred<AppIdentity>();
    const { api, calls } = fakeApi(view('voz', { customIcon: PNG }));
    const apiWithoutDialog: IdentityApi = { ...api, pickIcon: api.pickIcon, setIcon: (icon) => {
      calls.push({ call: 'icon', arg: icon });
      return pending.promise;
    } };
    const model = createIdentityModel(apiWithoutDialog);
    model.hydrate(view('voz', { customIcon: PNG }));
    expect(hasCustomIcon(model.snapshot().identity!)).toBe(true);
    const result = model.chooseIcon(CUSTOM_ICON);
    expect(calls).toEqual([{ call: 'icon', arg: CUSTOM_ICON }]);
    pending.resolve(view(CUSTOM_ICON, { customIcon: PNG }));
    await result;
    expect(model.snapshot().identity).toMatchObject({ icon: CUSTOM_ICON, customIcon: PNG });
  });

  test('restaurar pide el original, limpia el icono propio y muestra confirmación breve', async () => {
    const pending = deferred<AppIdentity>();
    const api: IdentityApi = {
      get: async () => view('custom', { customIcon: PNG }),
      setName: async () => view('k-globo'),
      setIcon: async () => view('voz'),
      pickIcon: async () => view('custom', { customIcon: PNG }),
      reset: () => pending.promise,
      onChanged: async () => () => undefined,
    };
    const timers = manualTimers();
    const model = createIdentityModel(api, timers);
    model.hydrate(view('custom', { customIcon: PNG }));
    const reset = model.reset();
    expect(model.snapshot().busy).toBe(true);
    pending.resolve(view('k-globo'));
    await reset;
    const done = model.snapshot();
    expect(done.identity).toEqual(view('k-globo'));
    expect(done.status.length).toBeGreaterThan(0);
    expect(done.error).toBe('');
    expect([...timers.scheduled.values()][0]?.ms).toBe(CONFIRM_MS);
    timers.runAll();
    expect(model.snapshot().status).toBe('');
  });

  test('un error claro al fallar y los controles se desbloquean', async () => {
    const api: IdentityApi = {
      get: async () => view('k-globo'),
      setName: async () => view('k-globo'),
      setIcon: async () => {
        throw 'Elige una imagen PNG de entre 16 y 1024 píxeles y menos de 1 MB.';
      },
      pickIcon: async () => view('custom', { customIcon: PNG }),
      reset: async () => view('k-globo'),
      onChanged: async () => () => undefined,
    };
    const model = createIdentityModel(api);
    model.hydrate(view('k-globo'));
    expect(await model.chooseIcon('voz')).toBe(false);
    expect(model.snapshot()).toMatchObject({
      busy: false,
      error: 'Elige una imagen PNG de entre 16 y 1024 píxeles y menos de 1 MB.',
      status: '',
    });
  });
});

describe('pantalla de icono: DOM', () => {
  test('bloquea los botones mientras aplica, marca el activo y conserva Tu imagen', async () => {
    const { setupIdentity } = await import('../../src/scripts/identity');
    const { doc, form, name, icons, pick, reset, save, error, status, custom, options } = fakeDocument();
    const pending = deferred<AppIdentity>();
    const { api, calls } = fakeApi(view('voz', { customIcon: PNG }));
    const apiWithPending: IdentityApi = {
      ...api,
      setIcon: (icon) => {
        calls.push({ call: 'icon', arg: icon });
        if (calls.filter((entry) => entry.call === 'icon').length === 1) return pending.promise;
        return Promise.resolve(view(icon, { customIcon: PNG }));
      },
    };
    const model = setupIdentity(doc as unknown as Document, apiWithPending);
    await flush();
    const customButton = options.find((button) => button.dataset.identityIcon === CUSTOM_ICON)!;
    expect(customButton.hidden).toBe(false);
    expect(custom.src).toBe('data:image/png;base64,iVBORw==');
    expect(options.find((button) => button.dataset.identityIcon === 'voz')?.getAttribute('aria-pressed')).toBe('true');
    expect(customButton.getAttribute('aria-pressed')).toBe('false');

    const voz = options.find((button) => button.dataset.identityIcon === 'voz')!;
    const cruce = options.find((button) => button.dataset.identityIcon === 'quiubo')!;
    voz.click();
    voz.click();
    cruce.click();
    expect(calls.filter((entry) => entry.call === 'icon')).toEqual([{ call: 'icon', arg: 'voz' }]);
    for (const button of options) expect(button.disabled).toBe(true);
    expect(pick.disabled).toBe(true);
    expect(reset.disabled).toBe(true);
    expect(save.disabled).toBe(true);
    expect(icons.getAttribute('aria-busy')).toBe('true');
    expect(form.getAttribute('aria-busy')).toBe('true');

    pending.resolve(view('voz', { customIcon: PNG }));
    await flush();
    for (const button of options) expect(button.disabled).toBe(false);
    expect(pick.disabled).toBe(false);
    expect(reset.disabled).toBe(false);
    expect(save.disabled).toBe(false);
    expect(status.hidden).toBe(false);
    expect(status.textContent.length).toBeGreaterThan(0);
    expect(error.hidden).toBe(true);

    customButton.click();
    await flush();
    expect(calls.at(-1)).toEqual({ call: 'icon', arg: CUSTOM_ICON });
    expect(customButton.getAttribute('aria-pressed')).toBe('true');
    expect(voz.getAttribute('aria-pressed')).toBe('false');

    reset.click();
    await flush();
    expect(calls.at(-1)).toEqual({ call: 'reset' });
    expect(customButton.hidden).toBe(true);
    expect(customButton.disabled).toBe(true);

    name.value = '  ';
    form.submit();
    await flush();
    expect(error.hidden).toBe(false);
    expect(error.textContent).toContain('nombre');
    expect(status.hidden).toBe(true);
  });

  test('la opción Tu imagen es un botón más, marcado sin depender del color y con foco visible', () => {
    const markup = read('src/components/whatsapp/settings/SettingsIdentity.astro');
    expect(markup).toContain('data-identity-icon="custom"');
    expect(markup).toContain('Tu imagen');
    expect(markup).toMatch(/aria-pressed=/);
    expect(markup).toContain('identity-mark');
    expect(markup).toContain('<svg');
    expect(markup).toContain('focus-visible:outline-2');
    expect(markup).toContain('disabled:cursor-not-allowed');
    expect(markup).toContain('role="status"');
    expect(markup).toContain('role="alert"');
    expect(markup).not.toContain('min-h-5');
    const style = markup.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? '';
    expect(style).toContain('var(--color-');
    expect(style).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(style).not.toMatch(/\brgba?\(|\bhsla?\(/);
    expect(style).toContain('identity-mark');
    expect(style).toMatch(/\.identity-options\s*\{[^}]*grid/);
    expect(style).toMatch(/identity-option-title[^}]*min-height/s);
  });
});
