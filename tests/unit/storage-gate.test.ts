import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  STORAGE_CODES,
  STORAGE_GATE_COPY,
  STORAGE_RETRY_ERROR,
  STORAGE_START_OVER_ERROR,
  STORAGE_STILL_BLOCKED,
  isAutoRetryState,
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

const RECOVERY_CODES: WaStorageCode[] = ['key_missing', 'key', 'key_invalid'];
const OTHER_CODES: WaStorageCode[] = [
  'keyring_unavailable',
  'no_space',
  'corrupt',
  'conflict',
  'busy',
  'other',
];
const KEY_ERROR_CODES: WaStorageCode[] = ['keyring_unavailable', 'key_missing', 'key_invalid'];

function phaseFor(code: WaStorageCode): WaStorageState['phase'] {
  return KEY_ERROR_CODES.includes(code) ? 'key_error' : 'error';
}

function stateFor(code: WaStorageCode): WaStorageState {
  return { phase: phaseFor(code), code };
}

describe('StorageGate.svelte real compilado con svelte/compiler', () => {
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

  test('arranque normal: oculto mientras carga y con ready, sin parpadeo', async () => {
    const status = deferred<WaStorageState>();
    harness.statusImpl = () => status.promise;
    const gate = mount();
    await settleStorageGate(gate);
    expect(harness.statusCalls).toBe(1);
    expect(harness.listenCalls).toBe(1);
    expect(gate.read().view.visible).toBe(false);
    expect(gate.read().view.kind).toBe('hidden');
    status.resolve({ phase: 'ready' });
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(false);
    expect(gate.read().state).toEqual({ phase: 'ready' });
    expect(gate.history().every((entry) => entry.startsWith('hidden'))).toBe(true);
    expect(dom.retryButton.focusCalls).toBe(0);
    expect(dom.appShell.inert).toBe(false);
    expect(timers.pending()).toBe(0);
  });

  test('arranque normal con starting y evento ready: nunca se muestra', async () => {
    const gate = await boot({ phase: 'starting' });
    harness.emit({ phase: 'ready' });
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(false);
    expect(gate.history().every((entry) => entry.startsWith('hidden'))).toBe(true);
  });

  test('si falla la consulta inicial (demo) sigue oculto y no lanza', async () => {
    harness.statusImpl = () => Promise.reject(new Error('sin Tauri'));
    const gate = mount();
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(false);
    harness.emit({ phase: 'error', code: 'no_space' });
    await settleStorageGate(gate);
    expect(gate.read().view).toMatchObject({ visible: true, code: 'no_space', role: 'alert' });
  });

  test('evento anterior al montaje: la consulta inicial trae el error y se ve', async () => {
    const gate = await boot({ phase: 'error', code: 'conflict' });
    expect(gate.read().view).toMatchObject({
      visible: true,
      kind: 'error',
      code: 'conflict',
      role: 'alert',
    });
    expect(gate.history().at(-1)).toBe('error:conflict:');
  });

  test('evento mientras llega la consulta: la respuesta vieja no pisa el estado nuevo', async () => {
    const status = deferred<WaStorageState>();
    harness.statusImpl = () => status.promise;
    const gate = mount();
    await settleStorageGate(gate);
    harness.emit({ phase: 'error', code: 'corrupt' });
    await settleStorageGate(gate);
    expect(gate.read().view).toMatchObject({ visible: true, code: 'corrupt' });
    status.resolve({ phase: 'starting' });
    await settleStorageGate(gate);
    expect(gate.read().view).toMatchObject({ visible: true, code: 'corrupt' });
    expect(gate.history().filter((entry) => entry.startsWith('error:corrupt')).length).toBe(1);
  });

  test('cada código desde el evento muestra sus textos y solo Reintentar cuando toca', async () => {
    for (const code of STORAGE_CODES) {
      harness.statusImpl = () => Promise.resolve({ phase: 'ready' });
      const gate = mount();
      await settleStorageGate(gate);
      const state = stateFor(code);
      harness.emit(state);
      await settleStorageGate(gate);
      if (isAutoRetryState(state)) {
        expect(gate.read().view.visible).toBe(false);
        timers.advance(3000);
        gate.flush();
      }
      const view = gate.read().view;
      expect(view).toMatchObject({
        visible: true,
        kind: 'error',
        code,
        role: 'alert',
        retryLabel: 'Reintentar',
        title: STORAGE_GATE_COPY[code].title,
      });
      expect(view.canStartOver).toBe(RECOVERY_CODES.includes(code));
      stop(gate);
    }
  });

  test('código desconocido se muestra como other sin filtrar el texto recibido', async () => {
    const gate = await boot({ phase: 'error', code: 'ruta/secreta' as WaStorageCode });
    const view = gate.read().view;
    expect(view.code).toBe('other');
    expect(view.title).toBe(STORAGE_GATE_COPY.other.title);
  });

  test('bloqueada con PIN: espera y aparece al desbloquear', async () => {
    dom.setLocked(true);
    const gate = await boot({ phase: 'error', code: 'no_space' });
    expect(gate.read().locked).toBe(true);
    expect(gate.read().view.visible).toBe(false);
    expect(dom.retryButton.focusCalls).toBe(0);
    dom.setLocked(false);
    await settleStorageGate(gate);
    expect(gate.read().locked).toBe(false);
    expect(gate.read().view).toMatchObject({ visible: true, code: 'no_space' });
    expect(dom.appShell.inert).toBe(true);
    expect(dom.retryButton.focusCalls).toBe(1);
  });

  test('sin dataset de bloqueo también espera (fail-closed)', async () => {
    delete dom.document.documentElement.dataset.locked;
    dom.lockScreen.hidden = false;
    const gate = await boot({ phase: 'migrating' });
    expect(gate.read().view.visible).toBe(false);
    dom.setLocked(false);
    await settleStorageGate(gate);
    expect(gate.read().view).toMatchObject({ visible: true, kind: 'migrating' });
  });

  test('llavero fallido con aviso en el bloqueo: una sola pantalla manda', async () => {
    dom.setLocked(true, true);
    const gate = await boot({ phase: 'key_error', code: 'keyring_unavailable' });
    expect(gate.read().locked).toBe(true);
    expect(gate.read().lockKeyringAlert).toBe(true);
    expect(gate.read().view.visible).toBe(false);
    dom.document.documentElement.dataset.locked = 'false';
    dom.lockScreen.hidden = false;
    dom.keyring.hidden = false;
    dom.window.dispatchEvent(new Event('shell-lock-changed'));
    gate.flush();
    expect(gate.read().view.visible).toBe(false);
    dom.setLocked(false);
    await settleStorageGate(gate);
    expect(gate.read().locked).toBe(false);
    expect(gate.read().lockKeyringAlert).toBe(false);
    expect(gate.read().view).toMatchObject({
      visible: true,
      code: 'keyring_unavailable',
      role: 'alert',
    });
  });

  test('migrando tras desbloquear y luego ready: se cierra', async () => {
    dom.setLocked(true);
    const gate = await boot({ phase: 'migrating' });
    expect(gate.read().view.visible).toBe(false);
    dom.setLocked(false);
    await settleStorageGate(gate);
    expect(gate.read().view).toMatchObject({ visible: true, kind: 'migrating', role: 'status' });
    harness.emit({ phase: 'ready' });
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(false);
    expect(dom.appShell.inert).toBe(false);
  });

  test('reintentar con fallo: se libera al instante y avisa sin tecnicismos', async () => {
    const gate = await boot({ phase: 'error', code: 'keyring_unavailable' });
    harness.retryImpl = () => Promise.reject(new Error('detalle interno /ruta'));
    const promise = gate.read().handleRetry();
    expect(gate.read().retrying).toBe(true);
    await promise;
    await settleStorageGate(gate);
    expect(gate.read()).toMatchObject({
      retrying: false,
      actionError: 'retry',
      message: STORAGE_RETRY_ERROR,
    });
    expect(timers.pending()).toBe(0);
    expect(gate.read().message).not.toMatch(/ruta|Error|detalle/);
    harness.retryImpl = () => Promise.resolve();
    const next = gate.read().handleRetry();
    gate.flush();
    expect(gate.read().actionError).toBe('');
    expect(gate.read().message).toBe('');
    await next;
    await settleStorageGate(gate);
    expect(harness.retryCalls).toBe(2);
    expect(gate.read().retrying).toBe(true);
  });

  test('reintentar no hace nada fuera de un error o mientras ya espera', async () => {
    const ready = await boot({ phase: 'ready' });
    await ready.read().handleRetry();
    expect(harness.retryCalls).toBe(0);
    stop(ready);
    const migrating = await boot({ phase: 'migrating' });
    await migrating.read().handleRetry();
    expect(harness.retryCalls).toBe(0);
    stop(migrating);
    const error = await boot({ phase: 'error', code: 'other' });
    const pending = deferred<void>();
    harness.retryImpl = () => pending.promise;
    const attempt = error.read().handleRetry();
    await error.read().handleRetry();
    expect(harness.retryCalls).toBe(1);
    pending.resolve();
    await attempt;
    await settleStorageGate(error);
    expect(error.read().retrying).toBe(true);
    expect(harness.retryCalls).toBe(1);
  });

  test('un evento durante el reintento manda: ignora el final pendiente', async () => {
    const gate = await boot({ phase: 'error', code: 'no_space' });
    const retry = deferred<void>();
    harness.retryImpl = () => retry.promise;
    const attempt = gate.read().handleRetry();
    gate.flush();
    expect(gate.read().retrying).toBe(true);
    harness.emit({ phase: 'ready' });
    await settleStorageGate(gate);
    expect(gate.read().view.visible).toBe(false);
    expect(gate.read().retrying).toBe(false);
    retry.reject(new Error('tarde'));
    await attempt;
    await settleStorageGate(gate);
    expect(gate.read()).toMatchObject({
      actionError: '',
      message: '',
      view: { visible: false },
    });
  });

  test('reintentar y volver el mismo código muestra «Sigue sin poder abrirse.»', async () => {
    const gate = await boot({ phase: 'error', code: 'no_space' });
    harness.retryImpl = () => Promise.resolve();
    const attempt = gate.read().handleRetry();
    await attempt;
    await settleStorageGate(gate);
    expect(gate.read().retrying).toBe(true);
    harness.emit({ phase: 'error', code: 'no_space' });
    await settleStorageGate(gate);
    expect(gate.read()).toMatchObject({
      retrying: false,
      notice: STORAGE_STILL_BLOCKED,
      message: STORAGE_STILL_BLOCKED,
      actionError: '',
      view: { visible: true, code: 'no_space', retryLabel: 'Reintentar' },
    });
    expect(gate.read().message).toBe('Sigue sin poder abrirse.');
    harness.retryImpl = () => Promise.resolve();
    const second = gate.read().handleRetry();
    gate.flush();
    expect(gate.read().message).toBe('');
    await second;
    harness.emit({ phase: 'error', code: 'corrupt' });
    await settleStorageGate(gate);
    expect(gate.read()).toMatchObject({
      retrying: false,
      notice: '',
      message: '',
      view: { visible: true, code: 'corrupt' },
    });
  });

  test('vincular de nuevo: solo en códigos de clave y espera al evento', async () => {
    for (const code of OTHER_CODES) {
      const gate = await boot({ phase: phaseFor(code), code });
      expect(gate.read().view.canStartOver).toBe(false);
      await gate.read().handleStartOver();
      expect(harness.startOverCalls).toBe(0);
      stop(gate);
    }
    harness.startOverCalls = 0;
    const gate = await boot({ phase: 'key_error', code: 'key_missing' });
    expect(gate.read().view.canStartOver).toBe(true);
    expect(gate.read().view.recovery).toContain('escanear');
    expect(gate.read().view.recovery).toContain('código QR');
    const pending = deferred<void>();
    harness.startOverImpl = () => pending.promise;
    const first = gate.read().handleStartOver();
    gate.flush();
    expect(harness.startOverCalls).toBe(1);
    expect(gate.read()).toMatchObject({
      startingOver: true,
      retrying: false,
      view: { startingOver: true, canStartOver: true },
    });
    await gate.read().handleStartOver();
    await gate.read().handleRetry();
    expect(harness.startOverCalls).toBe(1);
    expect(harness.retryCalls).toBe(0);
    pending.resolve();
    await first;
    await settleStorageGate(gate);
    expect(gate.read().startingOver).toBe(true);
    harness.emit({ phase: 'key_error', code: 'key_missing' });
    await settleStorageGate(gate);
    expect(gate.read()).toMatchObject({
      startingOver: false,
      notice: '',
      message: '',
      view: { visible: true, code: 'key_missing' },
    });
    expect(harness.startOverCalls).toBe(1);
  });

  test('vincular de nuevo con fallo avisa en sencillo y permite volver a intentarlo', async () => {
    const gate = await boot({ phase: 'error', code: 'key' });
    harness.startOverImpl = () => Promise.reject(new Error('detalle /privado'));
    await gate.read().handleStartOver();
    await settleStorageGate(gate);
    expect(gate.read()).toMatchObject({
      startingOver: false,
      actionError: 'start_over',
      message: STORAGE_START_OVER_ERROR,
    });
    expect(timers.pending()).toBe(0);
    expect(gate.read().message).not.toMatch(/privado|detalle/);
    harness.startOverImpl = () => Promise.resolve();
    const next = gate.read().handleStartOver();
    await next;
    await settleStorageGate(gate);
    expect(gate.read().actionError).toBe('');
    expect(gate.read().message).toBe('');
    expect(gate.read().startingOver).toBe(true);
    expect(harness.startOverCalls).toBe(2);
  });

  test('cancelar el diálogo nativo de vincular de nuevo libera sin mensaje de error', async () => {
    for (const cancellation of [{ code: 'cancelled' }, 'cancelled']) {
      harness.startOverCalls = 0;
      const gate = await boot({ phase: 'error', code: 'key_invalid' });
      harness.startOverImpl = () => Promise.reject(cancellation);
      await gate.read().handleStartOver();
      await settleStorageGate(gate);
      expect(gate.read()).toMatchObject({
        startingOver: false,
        actionError: '',
        notice: '',
        message: '',
        view: { visible: true, code: 'key_invalid', startingOver: false },
      });
      expect(timers.pending()).toBe(0);
      stop(gate);
    }
  });

  test('un evento durante vincular de nuevo cierra la pantalla y limpia la espera', async () => {
    const gate = await boot({ phase: 'error', code: 'key_invalid' });
    const pending = deferred<void>();
    harness.startOverImpl = () => pending.promise;
    const attempt = gate.read().handleStartOver();
    gate.flush();
    harness.emit({ phase: 'migrating' });
    await settleStorageGate(gate);
    expect(gate.read().view).toMatchObject({ visible: true, kind: 'migrating' });
    expect(gate.read().startingOver).toBe(false);
    pending.resolve();
    await attempt;
    await settleStorageGate(gate);
    expect(gate.read().view.kind).toBe('migrating');
  });
});
