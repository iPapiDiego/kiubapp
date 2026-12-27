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

describe('foco del compositor al terminar la voz', () => {
  test('cierra menús y enfoca el cuadro tras tick solo al pasar de activa a inactiva', async () => {
    const voiceActive = runtime.box(false);
    const area = fakeTextarea();
    let closeCalls = 0;
    const root = runtime.effectRoot(() => {
      modules.focus.watchVoiceFocus({
        getArea: () => area as unknown as HTMLTextAreaElement,
        voiceActive: () => voiceActive.value,
        closeMenus: () => { closeCalls += 1; },
      });
    });
    cleanups.push(root);
    runtime.flushSync();
    expect(closeCalls).toBe(0);
    expect(area.focusCalls).toEqual([]);

    voiceActive.value = true;
    runtime.flushSync();
    await settleComposer(runtime.flushSync);
    expect(closeCalls).toBe(0);
    expect(area.focusCalls).toEqual([]);

    voiceActive.value = false;
    runtime.flushSync();
    expect(closeCalls).toBe(1);
    expect(area.focusCalls).toEqual([]);
    await settleComposer(runtime.flushSync);
    expect(area.focusCalls).toEqual([undefined]);

    for (let i = 0; i < 5; i += 1) {
      runtime.flushSync();
      await settleComposer(runtime.flushSync);
    }
    expect(closeCalls).toBe(1);
    expect(area.focusCalls).toHaveLength(1);

    root();
    voiceActive.value = true;
    runtime.flushSync();
    voiceActive.value = false;
    runtime.flushSync();
    await settleComposer(runtime.flushSync);
    expect(closeCalls).toBe(1);
    expect(area.focusCalls).toHaveLength(1);
  });

  test('si la voz vuelve a empezar antes del tick no roba el foco', async () => {
    const voiceActive = runtime.box(true);
    const area = fakeTextarea();
    let closeCalls = 0;
    const root = runtime.effectRoot(() => {
      modules.focus.watchVoiceFocus({
        getArea: () => area as unknown as HTMLTextAreaElement,
        voiceActive: () => voiceActive.value,
        closeMenus: () => { closeCalls += 1; },
      });
    });
    cleanups.push(root);
    runtime.flushSync();
    await settleComposer(runtime.flushSync);

    voiceActive.value = false;
    runtime.flushSync();
    expect(closeCalls).toBe(1);
    voiceActive.value = true;
    runtime.flushSync();
    await settleComposer(runtime.flushSync);
    expect(area.focusCalls).toEqual([]);
  });
});
