import { afterEach, expect, test } from 'bun:test';
import { updateLockScreen } from '../../src/scripts/lock-screen';
import type { LockStatus } from '../../src/types';

function fakeDialog(content: object | null = {}) {
  return {
    open: true,
    isConnected: true,
    firstElementChild: content,
    close() {
      this.open = false;
    },
    showModal() {
      this.open = true;
    },
  };
}

const original = globalThis.document;
afterEach(() => {
  globalThis.document = original;
});

function fakeDocument(dialogs: ReturnType<typeof fakeDialog>[]): void {
  const element = () => ({
    hidden: true,
    inert: false,
    value: '',
    textContent: '',
    disabled: false,
    focus() {},
    contains: () => false,
  });
  const nodes = new Map<string, ReturnType<typeof element>>();
  globalThis.document = {
    getElementById: (id: string) => nodes.get(id) ?? nodes.set(id, element()).get(id),
    querySelectorAll: () => dialogs.filter((dialog) => dialog.open),
    activeElement: null,
  } as unknown as Document;
}

const status = (locked: boolean): LockStatus => ({
  enabled: true,
  locked,
  timeoutMinutes: 5,
  retryAfterSeconds: 0,
});

test('bloquear cierra los diálogos modales y desbloquear los devuelve', async () => {
  const open = fakeDialog();
  const abandoned = fakeDialog();
  fakeDocument([open, abandoned]);
  updateLockScreen(status(true));
  expect([open.open, abandoned.open]).toEqual([false, false]);
  updateLockScreen(status(true));
  abandoned.firstElementChild = null;
  updateLockScreen(status(false));
  await Promise.resolve();
  expect([open.open, abandoned.open]).toEqual([true, false]);
});
