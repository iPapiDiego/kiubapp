/** Modo de dos paneles con Rust: reenvío al desbloquear, reintento y bloqueo de arrastres. */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import {
  bus, chat, cleanup, hooks, mountPanel, mountSplit, resetLog, splitState, wait, windowTarget,
} from './two-panes-split-mode-harness';

beforeEach(() => { cleanup(); resetLog(); });
afterEach(() => { cleanup(); });
const sentModes = () => splitState.calls.map((call) => call.two);
const lock = (locked: boolean): void => {
  windowTarget.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked } }));
};

describe('3e-4 · modo de dos paneles sincronizado con Rust', () => {
  test('al desbloquear se reenvía siempre, aunque ya estuviera confirmado', async () => {
    await mountSplit();
    await wait(10);
    expect(sentModes().at(-1)).toBe(true);
    const beforeLock = splitState.calls.length;
    lock(true);
    await wait(10);
    // Durante el bloqueo se abren los dos chats: no se llama a Rust.
    bus.activatePanel('left');
    bus.selectConversation(chat('a'));
    bus.openBeside(chat('b'));
    await wait(10);
    expect(splitState.calls.length).toBe(beforeLock);
    lock(false);
    await wait(10);
    expect(splitState.calls.length).toBe(beforeLock + 1);
    expect(sentModes().at(-1)).toBe(true);
  });

  test('cerrar uno durante el bloqueo no llama a Rust; al desbloquear reenvía el modo nuevo', async () => {
    await mountSplit();
    await wait(10);
    lock(true);
    await wait(10);
    bus.activatePanel('left');
    bus.selectConversation(chat('a'));
    bus.openBeside(chat('b'));
    await wait(10);
    const before = splitState.calls.length;
    bus.closePanel('right');
    await wait(10);
    expect(splitState.calls.length).toBe(before);
    lock(false);
    await wait(10);
    expect(sentModes().at(-1)).toBe(false);
  });

  test('si falla con dos paneles se reintenta con espera y mientras tanto no se acepta nada', async () => {
    const left = mountPanel('left');
    bus.selectConversation(chat('a'));
    await wait(10);
    void left;
    splitState.fail = 1;
    mountPanel('right');
    bus.openBeside(chat('b'));
    await wait(5);
    expect(hooks.drag?.blocked?.()).toBe(true);
    expect(sentModes().filter((two) => two).length).toBe(1);
    await wait(140);
    expect(sentModes().filter((two) => two).length).toBe(2);
    expect(hooks.drag?.blocked?.()).toBe(false);
  });

  test('con un solo panel un fallo del modo no bloquea el arrastre', async () => {
    splitState.fail = 1;
    mountPanel('left');
    bus.selectConversation(chat('a'));
    await wait(10);
    expect(sentModes().length).toBe(1);
    expect(hooks.drag?.blocked?.()).toBe(false);
  });

  test('mientras el reenvío del desbloqueo está pendiente no se acepta nada', async () => {
    await mountSplit();
    await wait(10);
    lock(true);
    await wait(10);
    bus.activatePanel('left');
    bus.selectConversation(chat('a'));
    bus.openBeside(chat('b'));
    await wait(10);
    splitState.manual = true;
    const before = splitState.calls.length;
    lock(false);
    await wait(10);
    expect(hooks.drag?.blocked?.()).toBe(true);
    expect(splitState.calls.length).toBe(before + 1);
    const pending = splitState.calls.at(-1)!;
    expect(pending.two).toBe(true);
    expect(pending.settled).toBe(false);
    pending.resolve();
    await wait(10);
    expect(hooks.drag?.blocked?.()).toBe(false);
  });

  test('al recargar la vista se reenvía el modo actual antes de arrastrar', async () => {
    await mountSplit();
    await wait(10);
    cleanup();
    resetLog();
    await mountSplit();
    await wait(10);
    expect(sentModes()).toContain(true);
    expect(sentModes().at(-1)).toBe(true);
  });
});
