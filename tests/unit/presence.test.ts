import { describe, expect, test } from 'bun:test';
import {
  createPresenceController,
  presenceDesired,
  type PresenceConditions,
} from '../../src/scripts/presence';

const base: PresenceConditions = {
  focused: true,
  visible: true,
  locked: false,
  connected: true,
};

async function flush(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function fakeTimers() {
  let next = 1;
  const pending = new Map<number, () => void>();
  return {
    setTimer: (fn: () => void): ReturnType<typeof setTimeout> => {
      const id = next++;
      pending.set(id, fn);
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (timer: ReturnType<typeof setTimeout>): void => {
      pending.delete(timer as unknown as number);
    },
    runAll: (): void => {
      for (const [id, fn] of [...pending]) {
        pending.delete(id);
        fn();
      }
    },
    pending: (): number => pending.size,
  };
}

describe('presencia propia', () => {
  test('solo está disponible con foco, visibilidad, desbloqueo y conexión', () => {
    expect(presenceDesired(base)).toBe(true);
    for (const key of ['focused', 'visible', 'connected'] as const) {
      expect(presenceDesired({ ...base, [key]: false })).toBe(false);
    }
    expect(presenceDesired({ ...base, locked: true })).toBe(false);
  });

  test('no repite el mismo estado y reenvía al reconectar', async () => {
    const sent: boolean[] = [];
    const controller = createPresenceController(async (value) => { sent.push(value); });
    controller.sync(base);
    controller.sync(base);
    await flush();
    expect(sent).toEqual([true]);
    controller.sync(base, true);
    await flush();
    expect(sent).toEqual([true, true]);
  });

  test('espera antes de apagar tras perder el foco y lo hace inmediato al bloquear', async () => {
    const sent: boolean[] = [];
    const timers = fakeTimers();
    const controller = createPresenceController(async (value) => { sent.push(value); }, timers);
    controller.sync(base);
    await flush();
    controller.sync({ ...base, focused: false });
    await flush();
    expect(sent).toEqual([true]);
    expect(timers.pending()).toBe(1);
    timers.runAll();
    await flush();
    expect(sent).toEqual([true, false]);

    controller.sync(base);
    await flush();
    controller.sync({ ...base, locked: true });
    await flush();
    expect(sent).toEqual([true, false, true, false]);
  });
});
