import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import {
  fakeTextarea,
  loadComposerModules,
  loadHarnessRuntime,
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

function setup() {
  const area = fakeTextarea();
  let resolvePick: ((value: boolean) => void) | null = null;
  let rejectPick: ((error: Error) => void) | null = null;
  let pending = true;
  const picks: string[] = [];
  let menus!: ReturnType<typeof modules.menus.createComposerMenus>;
  const root = runtime.effectRoot(() => {
    menus = modules.menus.createComposerMenus({
      getArea: () => area as unknown as HTMLTextAreaElement,
      onpick: (kind: string) => {
        picks.push(kind);
        if (!pending) return Promise.resolve(true);
        return new Promise<boolean>((resolve, reject) => {
          resolvePick = resolve;
          rejectPick = reject;
        });
      },
    });
  });
  cleanups.push(root);
  runtime.flushSync();
  return {
    menus, area, picks,
    resolve: (value: boolean) => resolvePick!(value),
    reject: (error: Error) => rejectPick!(error),
  };
}

describe('menús de emojis y adjuntos', () => {
  test('abren y cierran alternándose sin dejar los dos visibles', () => {
    const { menus } = setup();
    expect(menus.emojiOpen).toBe(false);
    expect(menus.mediaOpen).toBe(false);
    expect(menus.mediaBusy).toBe(false);

    menus.toggleEmoji();
    expect(menus.emojiOpen).toBe(true);
    expect(menus.mediaOpen).toBe(false);
    menus.toggleMedia();
    expect(menus.emojiOpen).toBe(false);
    expect(menus.mediaOpen).toBe(true);

    menus.openMedia();
    expect(menus.emojiOpen).toBe(false);
    expect(menus.mediaOpen).toBe(true);

    menus.closeMedia();
    expect(menus.mediaOpen).toBe(false);
    menus.toggleEmoji();
    menus.closeEmoji();
    expect(menus.emojiOpen).toBe(false);

    menus.toggleEmoji();
    menus.toggleMedia();
    menus.closeAll();
    expect(menus.emojiOpen).toBe(false);
    expect(menus.mediaOpen).toBe(false);
  });

  test('pickKind cierra el menú, evita solapes, enfoca al acabar y se recupera de errores', async () => {
    const { menus, area, picks, resolve } = setup();
    menus.toggleMedia();
    expect(menus.mediaOpen).toBe(true);
    const first = menus.pickKind('image');
    expect(picks).toEqual(['image']);
    expect(menus.mediaOpen).toBe(false);
    expect(menus.mediaBusy).toBe(true);
    await menus.pickKind('video');
    expect(picks).toEqual(['image']);
    expect(menus.mediaBusy).toBe(true);
    expect(area.focusCalls).toEqual([]);
    resolve(true);
    await first;
    expect(menus.mediaBusy).toBe(false);
    expect(area.focusCalls).toEqual([undefined]);

    const failing = setup();
    failing.menus.toggleMedia();
    const rejected = failing.menus.pickKind('document');
    expect(failing.picks).toEqual(['document']);
    failing.reject(new Error('No se pudo abrir'));
    await expect(rejected).rejects.toThrow('No se pudo abrir');
    expect(failing.menus.mediaBusy).toBe(false);
    expect(failing.area.focusCalls).toEqual([undefined]);
  });
});
