/**
 * Panel de información · miniatura incrustada y foto real (E1).
 * Compila el componente real `InfoThumb.svelte` con el runtime nativo simulado
 * (`window.__TAURI_INTERNALS__`) y cuenta cada llamada para cortar cualquier
 * bucle infinito de microtareas sin colgar la prueba.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { compileComponent, settle } from '../fixtures/svelte-script-harness';

const dataUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;

interface ThumbProbe {
  peek: number;
  load: number;
  request: number;
  cancel: number;
  limit: number;
  capped: boolean;
  peekUrl: string | null;
  thumb: () => Promise<string | null>;
  real: () => Promise<string | null>;
}

const globals = globalThis as { __infoThumbTest?: ThumbProbe; window?: unknown };

const THUMB = 'data:image/png;base64,miniatura-incrustada';
const REAL = 'asset://localhost/%2Fcache%2Ffoto-real.jpg';

function probe(overrides: Partial<ThumbProbe> = {}): ThumbProbe {
  const state: ThumbProbe = {
    peek: 0,
    load: 0,
    request: 0,
    cancel: 0,
    limit: 20,
    capped: false,
    peekUrl: null,
    thumb: () => Promise.resolve(THUMB),
    // Por defecto la foto real sigue pendiente (aún descargando).
    real: () => new Promise<string | null>(() => {}),
    ...overrides,
  };
  globals.__infoThumbTest = state;
  return state;
}

const MEDIA_STUB = dataUrl(`
  export function peekPhotoThumb() {
    const t = globalThis.__infoThumbTest;
    t.peek += 1;
    if (t.peek > t.limit) { t.capped = true; return null; }
    return t.peekUrl;
  }
  export function loadMessageThumb() {
    const t = globalThis.__infoThumbTest;
    t.load += 1;
    if (t.load > t.limit) { t.capped = true; return Promise.resolve(null); }
    return t.thumb();
  }
  export function requestPhotoThumb() {
    const t = globalThis.__infoThumbTest;
    t.request += 1;
    if (t.request > t.limit) { t.capped = true; return Promise.resolve(null); }
    return t.real();
  }
  export function cancelPhotoThumb() {
    globalThis.__infoThumbTest.cancel += 1;
  }
`);

const ICON_STUB = dataUrl('export default function Icon() {}');

type InfoThumbMounted = {
  set(props: { message: unknown }): void;
  read(): unknown;
  stop(): void;
};
type MountInfoThumb = (props: { message: unknown }) => InfoThumbMounted;
let mounted: MountInfoThumb | null = null;

async function loadInfoThumb(): Promise<MountInfoThumb> {
  mounted ??= await compileComponent<{ message: unknown }>(
    'src/components/whatsapp/info/InfoThumb.svelte',
    'src',
    {
      '../../../scripts/media-data': MEDIA_STUB,
      '../../ui/Icon.svelte': ICON_STUB,
    },
  );
  return mounted;
}

function message(id: string) {
  return { id, chat_jid: 'demo@s.whatsapp.net', kind: 'image' };
}

function mountNative() {
  globals.window = { __TAURI_INTERNALS__: {} };
}

afterEach(() => {
  delete globals.__infoThumbTest;
  delete globals.window;
});

describe('E1 · InfoThumb no entra en bucle con la miniatura incrustada en caché', () => {
  test('la miniatura resuelta en microtarea se pinta una sola vez, sin bucle', async () => {
    mountNative();
    const state = probe({ limit: 20 });
    const infoThumb = await loadInfoThumb();
    const view = infoThumb({ message: message('m1') });
    await settle();
    await settle();

    expect(state.capped).toBe(false);
    expect({ peek: state.peek, load: state.load, request: state.request, cancel: state.cancel })
      .toEqual({ peek: 1, load: 1, request: 1, cancel: 0 });
    expect(view.read()).toBe(THUMB);

    view.stop();
    expect(state.cancel).toBe(1);
  });

  test('la foto real gana siempre a la miniatura, llegue antes o después', async () => {
    mountNative();
    const infoThumb = await loadInfoThumb();

    // Caso 1: primero la miniatura, después la foto real.
    const late = Promise.withResolvers<string | null>();
    let state = probe({ real: () => late.promise });
    let view = infoThumb({ message: message('m1') });
    await settle();
    expect(view.read()).toBe(THUMB);
    late.resolve(REAL);
    await settle();
    expect(view.read()).toBe(REAL);
    expect({ peek: state.peek, load: state.load, request: state.request, cancel: state.cancel })
      .toEqual({ peek: 1, load: 1, request: 1, cancel: 0 });
    view.stop();

    // Caso 2: la foto real resuelve antes que la miniatura incrustada.
    const thumb = Promise.withResolvers<string | null>();
    state = probe({ thumb: () => thumb.promise, real: () => Promise.resolve(REAL) });
    view = infoThumb({ message: message('m2') });
    await settle();
    expect(view.read()).toBe(REAL);
    thumb.resolve(THUMB);
    await settle();
    expect(view.read()).toBe(REAL);
    expect({ peek: state.peek, load: state.load, request: state.request, cancel: state.cancel })
      .toEqual({ peek: 1, load: 1, request: 1, cancel: 0 });
    view.stop();
  });

  test('un cambio de src no repite la petición ni la limpieza', async () => {
    mountNative();
    const state = probe();
    const infoThumb = await loadInfoThumb();
    const view = infoThumb({ message: message('m1') });
    await settle();
    expect(view.read()).toBe(THUMB);
    await settle();
    await settle();
    expect(state.peek).toBe(1);
    expect(state.load).toBe(1);
    expect(state.request).toBe(1);
    expect(state.cancel).toBe(0);

    // Cambiar de mensaje sí repite una vez para el nuevo y cancela el anterior.
    view.set({ message: message('m2') });
    await settle();
    expect(state.peek).toBe(2);
    expect(state.load).toBe(2);
    expect(state.request).toBe(2);
    expect(state.cancel).toBe(1);
    view.stop();
    expect(state.cancel).toBe(2);
  });

  test('la foto real ya en memoria no pide miniatura incrustada ni descarga', async () => {
    mountNative();
    const state = probe({ peekUrl: REAL });
    const infoThumb = await loadInfoThumb();
    const view = infoThumb({ message: message('m1') });
    await settle();
    expect(view.read()).toBe(REAL);
    expect({ peek: state.peek, load: state.load, request: state.request, cancel: state.cancel })
      .toEqual({ peek: 1, load: 0, request: 0, cancel: 0 });
    view.stop();
    expect(state.cancel).toBe(1);
  });

  test('sin runtime nativo usa la vista previa local sin tocar las colas', async () => {
    const state = probe();
    const infoThumb = await loadInfoThumb();
    const view = infoThumb({ message: message('m1') });
    await settle();
    expect(String(view.read())).toStartWith('data:image/svg+xml');
    expect({ peek: state.peek, load: state.load, request: state.request }).toEqual({ peek: 0, load: 0, request: 0 });
    view.stop();
  });
});
