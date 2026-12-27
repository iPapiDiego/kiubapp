/** Destino del arrastre: si wa_set_drop_target falla se reintenta y cada arrastre lo envía. */
import { afterEach, describe, expect, test, mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

Bun.plugin({ name: 'svelte-runes-drop-target', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const url = (path: string): string => pathToFileURL(resolve(ROOT, path)).href;
const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible', hasFocus: () => true, querySelector: () => null,
});
Object.assign(windowTarget, { __TAURI_INTERNALS__: {} });
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });

const calls: (string | null)[] = [];
const cleared: (string | undefined)[] = [];
const activated: string[] = [];
let failNext = false;
mock.module(url('src/lib/tauri/wa.ts'), () => ({
  waClearDropped: async (_active?: boolean, batchId?: string) => { cleared.push(batchId); },
  waSetDropTarget: async (jid: string | null) => {
    calls.push(jid);
    if (failNext) { failNext = false; throw new Error('ocupado'); }
  },
  waPickAttachments: async () => ({ files: [], rejected: [], selected: 0 }),
  waSendDropped: async () => ({ message: {} }),
  waRemoveAttachment: async () => {},
  waRetryAttachment: async () => ({ message: {} }),
  waDiscardAttachment: async () => {},
  waEnqueueDropped: async () => {},
  waStar: async () => {},
}));
const listeners = new Map<string, Set<(event: { payload: unknown }) => void>>();
mock.module('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: (event: { payload: unknown }) => void) => {
    const set = listeners.get(name) ?? new Set(); eventsSet(name, set).add(fn);
    return () => { set.delete(fn); };
  },
  emit: async () => {}, once: async () => () => {},
}));
function eventsSet(name: string, fallback: Set<(event: { payload: unknown }) => void>) {
  if (!listeners.has(name)) listeners.set(name, fallback);
  return listeners.get(name)!;
}
const emit = (name: string, payload: unknown): void => {
  for (const fn of [...(listeners.get(name) ?? [])]) fn({ payload });
};
const wait = (ms = 10): Promise<void> => new Promise((done) => setTimeout(done, ms));

const media = await import('../../../src/scripts/conversation-media-state.svelte.ts');
let stop: (() => void) | null = null;
afterEach(() => {
  stop?.(); stop = null;
  calls.length = 0; cleared.length = 0; activated.length = 0; listeners.clear();
  media.mediaUi.dropped = []; media.mediaUi.dragging = false; media.mediaUi.dragChatJid = undefined;
});

function mount(over: Partial<Parameters<typeof media.startMediaEvents>[5] & object> = {}): void {
  stop = media.startMediaEvents(
    true, () => true, () => 'a', () => {}, undefined,
    {
      singlePanel: () => false,
      panelAt: (x) => (x >= 340 && x < 840
        ? { side: 'left', chatJid: 'a', canDrop: true }
        : x >= 840 ? { side: 'right', chatJid: 'b', canDrop: true } : null),
      activate: (side) => { activated.push(side); },
      onDropRejected: () => {},
      ...over,
    } as Parameters<typeof media.startMediaEvents>[5],
  );
}

describe('3e-4 · destino del arrastre', () => {
  test('si wa_set_drop_target falla, se reintenta en el mismo arrastre', async () => {
    mount();
    await wait();
    failNext = true;
    emit('wa://drag-state', { active: true, x: 500, y: 300 });
    await wait();
    emit('wa://drag-state', { active: true, x: 505, y: 300 });
    await wait();
    expect(calls).toEqual(['a', 'a']);
  });

  test('al empezar un arrastre se envía siempre aunque se perdiera el fin anterior', async () => {
    mount();
    await wait();
    emit('wa://drag-state', { active: true, x: 500, y: 300 });
    await wait();
    expect(calls).toEqual(['a']);
    // Segundo arrastre sin aviso intermedio de fin.
    emit('wa://drag-state', { active: true, x: 500, y: 300 });
    await wait();
    expect(calls).toEqual(['a', 'a']);
  });

  test('al salir de los paneles se limpia el destino', async () => {
    mount();
    await wait();
    emit('wa://drag-state', { active: true, x: 500, y: 300 });
    await wait();
    emit('wa://drag-state', { active: true, x: 100, y: 300 });
    await wait();
    expect(calls).toEqual(['a', null]);
    emit('wa://drag-state', { active: false });
    await wait();
    expect(calls.at(-1)).toBe(null);
  });

  test('mientras el modo de dos paneles está bloqueado no se acepta nada', async () => {
    let blocked = true;
    mount({ blocked: () => blocked } as never);
    await wait();
    emit('wa://drag-state', { active: true, x: 500, y: 300 });
    await wait();
    expect(activated).toEqual([]);
    expect(calls).toEqual([]);
    expect(media.mediaUi.dragging).toBe(false);
    expect(media.mediaUi.dragChatJid).toBeUndefined();
    emit('wa://files-dropped', {
      files: [{ batchId: 'lote-bloqueado', index: 0, name: 'x.png', kind: 'image', size: 1, preview: null }],
      chatJid: 'a', rejected: [], selected: 1,
    });
    await wait();
    expect(media.mediaUi.dropped).toHaveLength(0);
    expect(cleared).toEqual(['lote-bloqueado']);
    blocked = false;
    emit('wa://drag-state', { active: true, x: 500, y: 300 });
    await wait();
    expect(activated).toEqual(['left']);
    expect(calls).toEqual(['a']);
  });
});
