import { describe, expect, test } from 'bun:test';
import { createSplitPanelMode } from '../../src/scripts/split-panel-mode';

interface FakeTimer { at: number; fn: () => void }

function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, FakeTimer>();
  return {
    setTimer(fn: () => void, ms: number): unknown {
      const id = next++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer(handle: unknown): void { timers.delete(handle as number); },
    pending: (): number => timers.size,
    now: (): number => now,
    async advance(ms: number): Promise<void> {
      const end = now + ms;
      for (;;) {
        let chosen: [number, FakeTimer] | null = null;
        for (const entry of timers) {
          if (entry[1].at > end) continue;
          if (!chosen || entry[1].at < chosen[1].at) chosen = entry;
        }
        if (!chosen) break;
        timers.delete(chosen[0]);
        now = chosen[1].at;
        chosen[1].fn();
        await Promise.resolve();
        await Promise.resolve();
      }
      now = end;
    },
  };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
};

describe('3e-4 · sincronización del modo de dos paneles', () => {
  test('una hora bloqueada no hace ninguna llamada ni deja temporizadores', async () => {
    const clock = fakeClock();
    let locked = true;
    let calls = 0;
    const driver = createSplitPanelMode({
      twoPanels: () => true,
      locked: () => locked,
      send: async () => { calls += 1; },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    driver.sync();
    await clock.advance(60 * 60 * 1000);
    expect(calls).toBe(0);
    expect(clock.pending()).toBe(0);
    locked = false;
    driver.resend();
    await flush();
    expect(calls).toBe(1);
    expect(driver.blocked()).toBe(false);
  });

  test('desbloqueado reintenta con espera creciente y un máximo; después solo con nuevo aviso', async () => {
    const clock = fakeClock();
    let calls = 0;
    const driver = createSplitPanelMode({
      twoPanels: () => true,
      send: async () => { calls += 1; throw new Error('fallo'); },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    driver.sync();
    await flush();
    expect(calls).toBe(1);
    expect(driver.blocked()).toBe(true);
    await clock.advance(99);
    expect(calls).toBe(1);
    await clock.advance(1);
    expect(calls).toBe(2);
    await clock.advance(399);
    expect(calls).toBe(2);
    await clock.advance(1);
    expect(calls).toBe(3);
    await clock.advance(1499);
    expect(calls).toBe(3);
    await clock.advance(1);
    expect(calls).toBe(4);
    await clock.advance(4999);
    expect(calls).toBe(4);
    await clock.advance(1);
    expect(calls).toBe(5);
    await clock.advance(60 * 60 * 1000);
    expect(calls).toBe(5);
    expect(clock.pending()).toBe(0);
    expect(driver.blocked()).toBe(true);
    // Un cambio de panel o inicio de arrastre vuelve a intentarlo.
    driver.sync();
    await flush();
    expect(calls).toBe(6);
  });

  test('con un solo panel no bloquea aunque el modo falle', async () => {
    const clock = fakeClock();
    let calls = 0;
    const driver = createSplitPanelMode({
      twoPanels: () => false,
      send: async () => { calls += 1; throw new Error('fallo'); },
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
    });
    driver.sync();
    await flush();
    expect(calls).toBe(1);
    expect(driver.blocked()).toBe(false);
    driver.resend();
    await flush();
    expect(driver.blocked()).toBe(false);
  });
});
