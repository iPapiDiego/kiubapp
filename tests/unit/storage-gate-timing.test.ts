import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  STORAGE_ACTION_WAIT_MS,
  STORAGE_AUTO_RETRY_DELAY_MS,
  STORAGE_STILL_BLOCKED,
} from '../../src/scripts/storage-gate';
import type { WaStorageCode, WaStorageState } from '../../src/types/wa-storage';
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

const INSTANT_CODES: WaStorageCode[] = [
  'keyring_unavailable',
  'no_space',
  'corrupt',
  'conflict',
  'key_missing',
  'key_invalid',
  'key',
];

describe('StorageGate: esperas, reintentos automáticos y temporizadores', () => {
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

  test('reintentar sigue ocupado hasta el siguiente evento aunque la llamada resuelva', async () => {
    const gate = await boot({ phase: 'error', code: 'no_space' });
    harness.retryImpl = () => Promise.resolve();
    const attempt = gate.read().handleRetry();
    await attempt;
    await settleStorageGate(gate);
    expect(gate.read()).toMatchObject({
      retrying: true,
      view: { retryLabel: 'Reintentando…', retrying: true, visible: true },
    });
    expect(timers.pending()).toBe(1);
    await gate.read().handleRetry();
    expect(harness.retryCalls).toBe(1);
    harness.emit({ phase: 'ready' });
    await settleStorageGate(gate);
    expect(gate.read()).toMatchObject({
      retrying: false,
      notice: '',
      message: '',
      view: { visible: false },
    });
    expect(timers.pending()).toBe(0);
    expect(harness.retryCalls).toBe(1);
  });

  test('reintentar se libera como máximo a los 20 s y luego avisa si vuelve el mismo código', async () => {
    const gate = await boot({ phase: 'error', code: 'no_space' });
    harness.retryImpl = () => Promise.resolve();
    const attempt = gate.read().handleRetry();
    await attempt;
    await settleStorageGate(gate);
    expect(gate.read().retrying).toBe(true);
    timers.advance(STORAGE_ACTION_WAIT_MS - 1);
    gate.flush();
    expect(gate.read()).toMatchObject({ retrying: true, view: { retryLabel: 'Reintentando…' } });
    timers.advance(1);
    gate.flush();
    expect(gate.read()).toMatchObject({
      retrying: false,
      message: '',
      view: { retryLabel: 'Reintentar', retrying: false },
    });
    expect(timers.pending()).toBe(0);
    expect(harness.retryCalls).toBe(1);
    harness.emit({ phase: 'error', code: 'no_space' });
    await settleStorageGate(gate);
    expect(gate.read()).toMatchObject({
      notice: STORAGE_STILL_BLOCKED,
      message: 'Sigue sin poder abrirse.',
    });
  });

  test('si el reintento devuelve otro código no muestra «Sigue sin poder abrirse.»', async () => {
    const gate = await boot({ phase: 'error', code: 'no_space' });
    harness.retryImpl = () => Promise.resolve();
    await gate.read().handleRetry();
    await settleStorageGate(gate);
    harness.emit({ phase: 'error', code: 'conflict' });
    await settleStorageGate(gate);
    expect(gate.read()).toMatchObject({
      retrying: false,
      notice: '',
      message: '',
      view: { visible: true, code: 'conflict', retryLabel: 'Reintentar' },
    });
  });

  test('vincular de nuevo sigue ocupado hasta el evento o 20 s', async () => {
    const gate = await boot({ phase: 'error', code: 'key_missing' });
    harness.startOverImpl = () => Promise.resolve();
    await gate.read().handleStartOver();
    await settleStorageGate(gate);
    expect(gate.read()).toMatchObject({
      startingOver: true,
      view: { startingOver: true, canStartOver: true },
    });
    expect(timers.pending()).toBe(1);
    await gate.read().handleStartOver();
    await gate.read().handleRetry();
    expect(harness.startOverCalls).toBe(1);
    expect(harness.retryCalls).toBe(0);
    timers.advance(STORAGE_ACTION_WAIT_MS - 1);
    gate.flush();
    expect(gate.read().startingOver).toBe(true);
    timers.advance(1);
    gate.flush();
    expect(gate.read()).toMatchObject({
      startingOver: false,
      retrying: false,
      message: '',
      view: { startingOver: false, retryLabel: 'Reintentar' },
    });
    expect(timers.pending()).toBe(0);
  });

  test('busy se muestra solo si sigue a los 3 s; antes queda oculto y sin foco', async () => {
    harness.statusImpl = () => Promise.resolve({ phase: 'error', code: 'busy' });
    const gate = mount();
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(false);
    expect(dom.retryButton.focusCalls).toBe(0);
    expect(timers.pending()).toBe(1);
    timers.advance(STORAGE_AUTO_RETRY_DELAY_MS - 1);
    gate.flush();
    expect(gate.read().view.visible).toBe(false);
    expect(gate.history().every((entry) => entry.startsWith('hidden'))).toBe(true);
    timers.advance(1);
    gate.flush();
    expect(gate.read().view).toMatchObject({ visible: true, code: 'busy', role: 'alert' });
    expect(dom.retryButton.focusCalls).toBe(1);
    expect(timers.pending()).toBe(0);
  });

  test('eventos repetidos de busy u other no reinician la cuenta de 3 s', async () => {
    harness.statusImpl = () => Promise.resolve({ phase: 'error', code: 'busy' });
    const gate = mount();
    await settleStorageGate(gate);
    timers.advance(2000);
    gate.flush();
    harness.emit({ phase: 'error', code: 'busy' });
    await settleStorageGate(gate);
    timers.advance(500);
    gate.flush();
    harness.emit({ phase: 'error', code: 'other' });
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(false);
    timers.advance(499);
    gate.flush();
    expect(gate.read().view.visible).toBe(false);
    timers.advance(1);
    gate.flush();
    expect(gate.read().view).toMatchObject({ visible: true, code: 'other', role: 'alert' });
    expect(gate.history().filter((entry) => !entry.startsWith('hidden'))).toEqual([
      'error:other:',
    ]);
  });

  test('ready cancela la espera de busy u other sin mostrar nada', async () => {
    harness.statusImpl = () => Promise.resolve({ phase: 'error', code: 'other' });
    const gate = mount();
    await settleStorageGate(gate);
    timers.advance(2000);
    harness.emit({ phase: 'ready' });
    await settleStorageGate(gate);
    expect(timers.pending()).toBe(0);
    timers.advance(10_000);
    gate.flush();
    expect(gate.read().view.visible).toBe(false);
    expect(gate.history().every((entry) => entry.startsWith('hidden'))).toBe(true);
  });

  test('migrating aparece al instante y cancela la espera de busy u other', async () => {
    harness.statusImpl = () => Promise.resolve({ phase: 'error', code: 'busy' });
    const gate = mount();
    await settleStorageGate(gate);
    timers.advance(2000);
    harness.emit({ phase: 'migrating' });
    await settleStorageGate(gate);
    expect(gate.read().view).toMatchObject({ visible: true, kind: 'migrating' });
    expect(timers.pending()).toBe(0);
    timers.advance(10_000);
    gate.flush();
    expect(gate.read().view).toMatchObject({ visible: true, kind: 'migrating' });
    harness.emit({ phase: 'ready' });
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(false);
  });

  test('los demás códigos aparecen al instante y sin temporizador', async () => {
    for (const code of INSTANT_CODES) {
      harness.statusImpl = () => Promise.resolve({ phase: 'ready' });
      const gate = mount();
      await settleStorageGate(gate);
      harness.emit({ phase: 'error', code });
      await settleStorageGate(gate);
      expect(gate.read().view).toMatchObject({ visible: true, code });
      expect(timers.pending()).toBe(0);
      stop(gate);
    }
    harness.statusImpl = () => Promise.resolve({ phase: 'ready' });
    const gate = mount();
    await settleStorageGate(gate);
    harness.emit({ phase: 'error', code: 'other' });
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(false);
    expect(timers.pending()).toBe(1);
    timers.advance(STORAGE_AUTO_RETRY_DELAY_MS);
    gate.flush();
    expect(gate.read().view).toMatchObject({ visible: true, code: 'other' });
  });

  test('busy cuenta los 3 s aunque la app esté bloqueada; al desbloquear aparece', async () => {
    dom.setLocked(true);
    harness.statusImpl = () => Promise.resolve({ phase: 'error', code: 'busy' });
    const gate = mount();
    await settleStorageGate(gate);
    expect(timers.pending()).toBe(1);
    timers.advance(STORAGE_AUTO_RETRY_DELAY_MS);
    gate.flush();
    expect(gate.read().view.visible).toBe(false);
    dom.setLocked(false);
    await settleStorageGate(gate);
    expect(gate.read().view).toMatchObject({ visible: true, code: 'busy' });
    expect(timers.pending()).toBe(0);
  });

  test('al desmontar se limpian los temporizadores de 3 s y de 20 s', async () => {
    harness.statusImpl = () => Promise.resolve({ phase: 'error', code: 'busy' });
    const busy = mount();
    await settleStorageGate(busy);
    expect(timers.pending()).toBe(1);
    stop(busy);
    expect(timers.pending()).toBe(0);

    const retryGate = await boot({ phase: 'error', code: 'no_space' });
    harness.retryImpl = () => Promise.resolve();
    await retryGate.read().handleRetry();
    await settleStorageGate(retryGate);
    expect(timers.pending()).toBe(1);
    stop(retryGate);
    expect(timers.pending()).toBe(0);

    const startGate = await boot({ phase: 'error', code: 'key' });
    harness.startOverImpl = () => Promise.resolve();
    await startGate.read().handleStartOver();
    await settleStorageGate(startGate);
    expect(timers.pending()).toBe(1);
    stop(startGate);
    expect(timers.pending()).toBe(0);
  });

  test('una llamada que resuelve tras desmontar no deja ningún temporizador', async () => {
    const gate = await boot({ phase: 'error', code: 'key_missing' });
    const retry = deferred<void>();
    harness.retryImpl = () => retry.promise;
    const attempt = gate.read().handleRetry();
    gate.flush();
    stop(gate);
    retry.resolve();
    await attempt;
    await settleStorageGate(null);
    expect(timers.pending()).toBe(0);
    expect(gate.read().actionError).toBe('');
  });
});
