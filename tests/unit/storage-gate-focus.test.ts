import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { STORAGE_AUTO_RETRY_DELAY_MS } from '../../src/scripts/storage-gate';
import type { WaStorageState } from '../../src/types/wa-storage';
import {
  deferred,
  settleStorageGate,
  type FakeStorageGateDom,
  type FakeTimers,
  type MountedStorageGate,
  type StorageGateHarness,
} from '../fixtures/storage-gate-harness';
import {
  beginStorageGateRig,
  endStorageGateRig,
  setupStorageGateRig,
  type StorageGateRig,
} from '../fixtures/storage-gate-rig';

describe('StorageGate: foco y limpieza', () => {
  let rig: StorageGateRig;
  let harness: StorageGateHarness;
  let dom: FakeStorageGateDom;
  let timers: FakeTimers;

  beforeAll(setupStorageGateRig);
  beforeEach(() => {
    rig = beginStorageGateRig();
    harness = rig.harness;
    dom = rig.dom;
    timers = rig.timers;
  });
  afterEach(endStorageGateRig);
  const mount = () => rig.mount();
  const stop = (gate: MountedStorageGate) => rig.stop(gate);
  const boot = (status: WaStorageState) => rig.boot(status);

  test('foco: va a Reintentar al aparecer el error y vuelve al cerrar', async () => {
    const gate = await boot({ phase: 'ready' });
    dom.document.activeElement = dom.previous;
    harness.emit({ phase: 'error', code: 'corrupt' });
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(true);
    expect(dom.retryButton.focusCalls).toBe(1);
    expect(dom.document.activeElement).toBe(dom.retryButton);
    expect(dom.appShell.inert).toBe(true);
    harness.emit({ phase: 'ready' });
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(false);
    expect(dom.previous.focusCalls).toBe(1);
    expect(dom.document.activeElement).toBe(dom.previous);
    expect(dom.appShell.inert).toBe(false);
  });

  test('foco: si el error llega en la consulta inicial también enfoca y devuelve', async () => {
    dom.document.activeElement = dom.previous;
    const gate = await boot({ phase: 'key_error', code: 'key_invalid' });
    expect(dom.retryButton.focusCalls).toBe(1);
    expect(dom.document.activeElement).toBe(dom.retryButton);
    harness.emit({ phase: 'ready' });
    await settleStorageGate(gate);
    expect(dom.previous.focusCalls).toBe(1);
    expect(dom.document.activeElement).toBe(dom.previous);
  });

  test('foco: al volver el mismo código tras reintentar recupera Reintentar', async () => {
    const gate = await boot({ phase: 'error', code: 'other' });
    expect(dom.retryButton.focusCalls).toBe(1);
    const pending = deferred<void>();
    harness.retryImpl = () => pending.promise;
    const attempt = gate.read().handleRetry();
    gate.flush();
    dom.document.activeElement = dom.document.body;
    pending.resolve();
    await attempt;
    await settleStorageGate(gate);
    expect(gate.read().retrying).toBe(true);
    expect(dom.retryButton.focusCalls).toBe(1);
    harness.emit({ phase: 'error', code: 'other' });
    await settleStorageGate(gate);
    expect(gate.read()).toMatchObject({
      retrying: false,
      message: 'Sigue sin poder abrirse.',
    });
    expect(dom.document.activeElement).toBe(dom.retryButton);
    expect(dom.retryButton.focusCalls).toBe(2);
  });

  test('foco: busy aparece a los 3 s, enfoca Reintentar y el bloqueo no devuelve el foco detrás', async () => {
    const gate = await boot({ phase: 'ready' });
    dom.document.activeElement = dom.previous;
    harness.emit({ phase: 'error', code: 'busy' });
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(false);
    expect(dom.retryButton.focusCalls).toBe(0);
    timers.advance(STORAGE_AUTO_RETRY_DELAY_MS);
    gate.flush();
    expect(gate.read().view).toMatchObject({ visible: true, code: 'busy' });
    expect(dom.retryButton.focusCalls).toBe(1);
    dom.setLocked(true);
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(false);
    expect(dom.previous.focusCalls).toBe(0);
    expect(dom.appShell.inert).toBe(true);
  });

  test('limpieza: quita el listener de bloqueo, el de almacenamiento y no aplica estado tardío', async () => {
    const status = deferred<WaStorageState>();
    harness.statusImpl = () => status.promise;
    const gate = mount();
    await settleStorageGate(gate);
    expect(dom.window.listenerCount('shell-lock-changed')).toBe(1);
    expect(harness.handlers.size).toBe(1);
    stop(gate);
    expect(dom.window.listenerCount('shell-lock-changed')).toBe(0);
    expect(dom.window.removeCount).toBeGreaterThan(0);
    expect(harness.unlistenCalls).toBe(1);
    expect(harness.handlers.size).toBe(0);
    status.resolve({ phase: 'error', code: 'corrupt' });
    await Promise.resolve();
    expect(dom.retryButton.focusCalls).toBe(0);
    expect(dom.appShell.inert).toBe(false);
    harness.emit({ phase: 'error', code: 'corrupt' });
    expect(gate.read().view.visible).toBe(false);
    expect(gate.read().state).toEqual({ phase: 'starting' });
    expect(timers.pending()).toBe(0);
  });

  test('limpieza: si el listener de almacenamiento llega tarde tras desmontar, se limpia igual', async () => {
    const listen = deferred<() => void>();
    let unlisten: (() => void) | undefined;
    harness.listenImpl = (_handler, done) => {
      unlisten = done;
      return listen.promise;
    };
    const gate = mount();
    await settleStorageGate(gate);
    stop(gate);
    expect(harness.unlistenCalls).toBe(0);
    listen.resolve(unlisten!);
    await settleStorageGate(null);
    expect(harness.unlistenCalls).toBe(1);
    expect(harness.handlers.size).toBe(0);
    expect(dom.window.listenerCount('shell-lock-changed')).toBe(0);
  });

  test('limpieza: una respuesta pendiente de reintentar o vincular no cambia nada al desmontar', async () => {
    const gate = await boot({ phase: 'error', code: 'key_missing' });
    const retry = deferred<void>();
    harness.retryImpl = () => retry.promise;
    const retryAttempt = gate.read().handleRetry();
    gate.flush();
    stop(gate);
    retry.reject(new Error('tarde'));
    await retryAttempt;
    await settleStorageGate(null);
    expect(gate.read().actionError).toBe('');
    expect(harness.unlistenCalls).toBe(1);
    expect(dom.window.listenerCount('shell-lock-changed')).toBe(0);
    expect(timers.pending()).toBe(0);
  });
});
