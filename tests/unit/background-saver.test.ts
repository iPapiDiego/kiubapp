import { describe, expect, test } from 'bun:test';
import { createBackgroundSaver, SAVER_DELAY_MS, startVisibleClock } from '../../src/scripts/background-saver';
import { ConversationCache } from '../../src/scripts/conversation-cache';

function fakeClock() {
  let now = 0;
  let next = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  return {
    now: () => now,
    setTimer: (run: () => void, ms: number) => {
      timers.set(++next, { at: now + ms, run });
      return next as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: (id: ReturnType<typeof setTimeout>) => { timers.delete(id as unknown as number); },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at > now) continue;
        timers.delete(id);
        timer.run();
      }
    },
    pending: () => timers.size,
  };
}

function setup() {
  const clock = fakeClock();
  let listener = () => {};
  const doc = {
    visibilityState: 'visible',
    addEventListener: (_: string, fn: () => void) => { listener = fn; },
    removeEventListener: () => {},
  };
  const saver = createBackgroundSaver({ doc: () => doc, ...clock });
  const events: boolean[] = [];
  saver.subscribe((saving) => events.push(saving));
  const stop = saver.start();
  const see = (visible: boolean) => {
    doc.visibilityState = visible ? 'visible' : 'hidden';
    listener();
  };
  return { clock, saver, events, see, stop };
}

describe('ahorro en segundo plano', () => {
  test('un cambio breve de ventana no hace nada', () => {
    const { clock, saver, events, see } = setup();
    see(false);
    clock.advance(SAVER_DELAY_MS - 1);
    see(true);
    clock.advance(SAVER_DELAY_MS);
    expect(saver.isSaving()).toBe(false);
    expect(events).toEqual([]);
    expect(clock.pending()).toBe(0);
  });

  test('a los 3 minutos entra en ahorro y al volver sale en el mismo aviso', () => {
    const { clock, saver, events, see } = setup();
    see(false);
    clock.advance(SAVER_DELAY_MS);
    expect(saver.isSaving()).toBe(true);
    see(true);
    expect(saver.isSaving()).toBe(false);
    expect(events).toEqual([true, false]);
  });

  test('ocultarse otra vez no reinicia la cuenta', () => {
    const { clock, saver, see } = setup();
    see(false);
    clock.advance(SAVER_DELAY_MS - 10);
    see(false);
    clock.advance(10);
    expect(saver.isSaving()).toBe(true);
  });

  test('un oyente que falla no impide avisar al resto, y parar también sale', () => {
    const { clock, saver, events, see, stop } = setup();
    saver.subscribe(() => { throw new Error('x'); });
    see(false);
    clock.advance(SAVER_DELAY_MS);
    stop();
    expect(saver.isSaving()).toBe(false);
    expect(events).toEqual([true, false]);
  });

  test('el reloj de la interfaz se para en ahorro y se pone al día al volver', async () => {
    let toggle = (_: boolean) => {};
    let ticks = 0;
    const stop = startVisibleClock(() => { ticks += 1; }, 5, (fn) => { toggle = fn; return () => {}; });
    toggle(true);
    await Bun.sleep(25);
    expect(ticks).toBe(0);
    toggle(false);
    expect(ticks).toBe(1);
    stop();
  });

  test('la caché de conversaciones conserva solo el chat abierto', () => {
    const cache = new ConversationCache();
    for (const jid of ['a', 'b', 'c']) cache.set(jid, { messages: [], nextBefore: null });
    cache.keepOnly('b');
    expect(cache.size).toBe(1);
    expect(cache.get('b')).not.toBeNull();
  });
});
