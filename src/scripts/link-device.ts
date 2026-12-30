import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauriRuntime } from '../lib/platform';
import { waPairPhone, waPairQr, waStatus } from '../lib/tauri/wa';
import { onWaStorage, waStorageStatus } from '../lib/tauri/wa-storage';
import type { WaPairCodeEvent, WaQrEvent, WaState, WaStateEvent } from '../types/wa';
import { formatCountdown, formatPairCode, normalizePhone } from './pairing';
import { canShowData } from './data-state';
import { isSidecarUnavailable, QR_REFRESH_FALLBACK_MS } from './link-device-state';
import { retryUntil } from './retry';
import { normalizeStorageState } from './storage-gate';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const states: WaState[] = ['starting', 'unpaired', 'pairing', 'connecting'];
states.push('connected', 'disconnected', 'logged_out');
const native = isTauriRuntime();
const tabs = [$<HTMLButtonElement>('tab-qr'), $<HTMLButtonElement>('tab-phone')];
const panels = [$<HTMLElement>('panel-qr'), $<HTMLElement>('panel-phone')];
let state: WaState | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
let deadline = 0;
let qrBusy = false;
let qrVisible = false;
let qrFallback: ReturnType<typeof setTimeout> | undefined;
let qrAwaiting = false;
let qrRequested = false;
let statusBusy = false;
let statusToken = 0;
let engineTimer: ReturnType<typeof setTimeout> | undefined;
const ENGINE_ERROR_DELAY_MS = 10_000;
let pairCode = '';
let disposed = false;
let storageReady = false;
let storageTimer: ReturnType<typeof setTimeout> | undefined;
const listeners: UnlistenFn[] = [];
const STATUS_MAX_ATTEMPTS = 5;

function clearStorageTimer(): void {
  if (storageTimer !== undefined) clearTimeout(storageTimer);
  storageTimer = undefined;
}

function armStorageTimer(): void {
  clearStorageTimer();
  storageTimer = setTimeout(() => {
    storageTimer = undefined;
    if (disposed || storageReady || state !== null || appLocked()) return;
    showEngineError();
  }, ENGINE_ERROR_DELAY_MS);
}

/** El puente solo se consulta cuando el almacén ya está listo (tras el llavero). */
function applyStorageState(raw: unknown): void {
  if (storageReady || normalizeStorageState(raw).phase !== 'ready') return;
  storageReady = true;
  clearStorageTimer();
  if (!disposed && !appLocked() && state === null) void checkStatus();
}

/** Pide el estado del almacén y deja un aviso con Reintentar si no contesta. */
function retryStorage(): void {
  if (disposed || storageReady) return;
  hideEngineError();
  if (state === null) setMessage('wa-status', 'Iniciando…');
  armStorageTimer();
  void waStorageStatus()
    .then((next) => applyStorageState(next))
    .catch(() => {
      // El plazo de armStorageTimer enseña el aviso con Reintentar.
    });
}

function isWaState(value: unknown): value is WaState {
  return typeof value === 'string' && states.includes(value as WaState);
}

function appLocked(): boolean {
  return document.documentElement.dataset.locked !== 'false';
}

function setMessage(id: 'wa-status', text: string, error = false): void {
  const node = $<HTMLElement>(id);
  node.textContent = text;
  node.classList.toggle('text-error', error);
  node.classList.toggle('text-on-surface-variant', !error);
}

function activateTab(index: number, focusTab = false): void {
  tabs.forEach((tab, i) => {
    const active = i === index;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    panels[i].hidden = !active;
  });
  if (focusTab) tabs[index].focus();
}

function stopCountdown(): void {
  if (timer) clearInterval(timer);
  timer = undefined;
}

function stopQrFallback(): void {
  if (qrFallback !== undefined) clearTimeout(qrFallback);
  qrFallback = undefined;
}

function armQrFallback(): void {
  stopQrFallback();
  qrFallback = setTimeout(() => {
    qrFallback = undefined;
    if (qrVisible || canShowData(state)) return;
    void requestQr('Actualizando código…');
  }, QR_REFRESH_FALLBACK_MS);
}

function showQrPlaceholder(text: string): void {
  const img = $<HTMLImageElement>('qr-image');
  img.hidden = true;
  img.removeAttribute('src');
  const placeholder = $('qr-placeholder');
  placeholder.hidden = false;
  placeholder.textContent = text;
  $('qr-countdown').textContent = '';
  $<HTMLButtonElement>('qr-retry').hidden = true;
}

function resetQrView(): void {
  stopCountdown();
  stopQrFallback();
  qrVisible = false;
  qrAwaiting = false;
  qrRequested = false;
  showQrPlaceholder('Generando código…');
}

function hideDataViews(): void {
  document
    .querySelectorAll<HTMLElement>(
      '#chats-view, #gallery-view, #starred-view, #profile-view, #calls-view, ' +
        '#status-view, #communities-view, #settings-panel',
    )
    .forEach((view) => {
      view.hidden = true;
    });
}

function showEngineError(): void {
  resetQrView();
  clearPairCode();
  $('link-device').hidden = false;
  hideDataViews();
  $('link-methods').hidden = true;
  $('engine-error').hidden = false;
  $<HTMLButtonElement>('engine-retry').disabled = false;
  setMessage('wa-status', '');
}

function hideEngineError(): void {
  const error = $('engine-error');
  if (!error.hidden) error.hidden = true;
  const methods = $('link-methods');
  if (methods.hidden) methods.hidden = false;
}

function clearPairCode(): void {
  pairCode = '';
  $('pair-code').textContent = '';
  $('pair-code-area').hidden = true;
  $('copy-message').textContent = '';
}

function tick(): void {
  if (!qrVisible) return;
  const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  const countdown = $('qr-countdown');
  if (remaining > 0) {
    countdown.textContent = `El código caduca en ${formatCountdown(remaining)}`;
    return;
  }
  stopCountdown();
  qrVisible = false;
  qrAwaiting = true;
  showQrPlaceholder('Actualizando código…');
  armQrFallback();
}

async function requestQr(placeholderText = 'Generando código…'): Promise<void> {
  if (!native || qrBusy || canShowData(state) || appLocked()) return;
  qrBusy = true;
  qrRequested = true;
  const retry = $<HTMLButtonElement>('qr-retry');
  retry.hidden = true;
  if (!qrVisible) $('qr-placeholder').textContent = placeholderText;
  try {
    await waPairQr();
  } catch {
    if (!canShowData(state)) {
      resetQrView();
      $('qr-placeholder').textContent = 'No se pudo generar el código.';
      retry.hidden = false;
      setMessage('wa-status', 'No se pudo generar el código QR. Inténtalo de nuevo.', true);
    }
  } finally {
    qrBusy = false;
  }
}

function handleQr(payload: WaQrEvent): void {
  if (!payload || typeof payload.png !== 'string') return;
  if (!payload.png.startsWith('data:image/png;base64,')) return;
  if (canShowData(state)) return;
  stopQrFallback();
  qrAwaiting = false;
  qrRequested = false;
  const img = $<HTMLImageElement>('qr-image');
  img.src = payload.png;
  img.hidden = false;
  qrVisible = true;
  $('qr-placeholder').hidden = true;
  $<HTMLButtonElement>('qr-retry').hidden = true;
  const seconds = Number(payload.expires_in);
  const ttl = Number.isFinite(seconds) && seconds > 0 ? seconds : 30;
  deadline = Date.now() + Math.max(0, ttl) * 1000;
  stopCountdown();
  tick();
  if (qrVisible) timer = setInterval(tick, 1000);
}

function handlePairCode(payload: WaPairCodeEvent): void {
  if (!payload || typeof payload.code !== 'string') return;
  const formatted = formatPairCode(payload.code);
  if (!formatted) return;
  pairCode = formatted;
  $('pair-code').textContent = formatted;
  $('copy-message').textContent = '';
  $('pair-code-area').hidden = false;
  activateTab(1);
  setMessage('wa-status', 'Código listo. Escríbelo en tu teléfono para vincular.');
}

function clearEngineTimer(): void {
  if (engineTimer !== undefined) clearTimeout(engineTimer);
  engineTimer = undefined;
}

function handleState(next: WaState, reconnecting = false, history?: WaStateEvent['history']): void {
  if (!isWaState(next)) return;
  clearEngineTimer();
  hideEngineError();
  const changed = next !== state;
  state = next;
  const showData = canShowData(next);
  document.documentElement.dataset.waState = next;
  $('link-device').hidden = showData;
  window.dispatchEvent(
    new CustomEvent('wa-state-change', { detail: { state: next, reconnecting, history } }),
  );
  if (showData) {
    resetQrView();
    clearPairCode();
    setMessage('wa-status', '');
    return;
  }
  syncQrFlow(changed);
}

function syncQrFlow(changed: boolean): void {
  if (state === 'starting') {
    resetQrView();
    clearPairCode();
    setMessage('wa-status', 'Iniciando…');
    return;
  }
  if (state === 'pairing') {
    if (changed) setMessage('wa-status', 'Esperando vinculación…');
    if (!qrVisible && !qrBusy && !qrAwaiting && !qrRequested) void requestQr();
    return;
  }
  clearPairCode();
  if (changed || (!qrVisible && !qrBusy && !qrAwaiting && !qrRequested)) {
    resetQrView();
    setMessage('wa-status', '');
    void requestQr();
  }
}

function onLockChanged(event: Event): void {
  const nextLocked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
  if (nextLocked || !native) return;
  if (state === null) {
    $('link-device').hidden = true;
    if (storageReady) void checkStatus();
    else retryStorage();
    return;
  }
  if (canShowData(state)) return;
  if (!qrVisible) resetQrView();
  syncQrFlow(false);
}

async function submitPhone(): Promise<void> {
  const input = $<HTMLInputElement>('phone-input');
  const error = $('phone-error');
  const digits = normalizePhone(input.value);
  if (!digits) {
    error.textContent =
      'Introduce un número válido: entre 8 y 15 dígitos con el prefijo de país.';
    input.setAttribute('aria-invalid', 'true');
    input.focus();
    return;
  }
  error.textContent = '';
  input.removeAttribute('aria-invalid');
  clearPairCode();
  resetQrView();
  const button = $<HTMLButtonElement>('phone-submit');
  button.disabled = true;
  setMessage('wa-status', 'Solicitando código…');
  try {
    await waPairPhone(digits);
  } catch {
    setMessage('wa-status', 'No se pudo solicitar el código. Inténtalo de nuevo.', true);
  } finally {
    button.disabled = !native;
  }
}

async function copyCode(): Promise<void> {
  if (!pairCode) return;
  try {
    await navigator.clipboard.writeText(pairCode);
    $('copy-message').textContent = 'Código copiado.';
  } catch {
    $('copy-message').textContent = 'No se pudo copiar. Selecciona el código manualmente.';
  }
}

async function checkStatus(): Promise<void> {
  if (!storageReady) {
    if (state === null) setMessage('wa-status', 'Iniciando…');
    return;
  }
  const token = ++statusToken;
  clearEngineTimer();
  engineTimer = setTimeout(() => {
    engineTimer = undefined;
    if (token !== statusToken || disposed || appLocked()) return;
    showEngineError();
  }, ENGINE_ERROR_DELAY_MS);
  try {
    const event = await retryUntil(() => waStatus(), {
      isCancelled: () => disposed || appLocked() || token !== statusToken,
      shouldRetry: (error) => isSidecarUnavailable(error),
      maxAttempts: STATUS_MAX_ATTEMPTS,
    });
    clearEngineTimer();
    if (token !== statusToken || disposed || appLocked()) return;
    if (event && isWaState(event.state)) {
      handleState(event.state, event.reconnecting === true, event.history);
    }
  } catch (error) {
    if (token !== statusToken || disposed || appLocked()) {
      clearEngineTimer();
      return;
    }
    if (isSidecarUnavailable(error)) {
      if (state === null) {
        if (engineTimer === undefined) showEngineError();
      } else {
        clearEngineTimer();
      }
      return;
    }
    clearEngineTimer();
    if (state === null) showEngineError();
  }
}

function setupTabs(): void {
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => {
      activateTab(index);
      if (index === 1) $<HTMLInputElement>('phone-input').focus();
      if (index === 0 && native && !qrVisible && !qrBusy && !qrAwaiting && !qrRequested) {
        void requestQr();
      }
    });
    tab.addEventListener('keydown', (event) => {
      let next = -1;
      if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
      else if (event.key === 'ArrowLeft') next = (index + tabs.length - 1) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      if (next < 0) return;
      event.preventDefault();
      activateTab(next, true);
    });
  });
  activateTab(0);
}

setupTabs();
$('phone-form').addEventListener('submit', (e) => { e.preventDefault(); void submitPhone(); });
$('phone-input').addEventListener('input', () => {
  const input = $<HTMLInputElement>('phone-input');
  const invalid = input.getAttribute('aria-invalid') === 'true';
  if (!invalid || !normalizePhone(input.value)) return;
  $('phone-error').textContent = '';
  input.removeAttribute('aria-invalid');
});
$('copy-code').addEventListener('click', () => void copyCode());
$('qr-retry').addEventListener('click', () => void requestQr());
$('engine-retry').addEventListener('click', () => {
  if (statusBusy) return;
  statusBusy = true;
  const button = $<HTMLButtonElement>('engine-retry');
  button.disabled = true;
  if (!storageReady) {
    retryStorage();
    statusBusy = false;
    button.disabled = false;
    return;
  }
  void checkStatus().finally(() => {
    statusBusy = false;
    button.disabled = false;
  });
});

if (!native) {
  const ids = ['phone-submit', 'qr-retry', 'copy-code', 'engine-retry'];
  ids.forEach((id) => ($<HTMLButtonElement>(id).disabled = true));
  $('qr-placeholder').textContent = 'Disponible en la aplicación de escritorio.';
  setMessage('wa-status', 'Disponible en la aplicación de escritorio.');
  $('link-device').hidden = true;
  document.documentElement.dataset.waState = 'connected';
  window.dispatchEvent(
    new CustomEvent('wa-state-change', { detail: { state: 'connected', reconnecting: false } }),
  );
} else {
  const addListener = (unlisten: UnlistenFn): void => {
    if (disposed) unlisten();
    else listeners.push(unlisten);
  };
  const onHide = (): void => {
    disposed = true;
    stopCountdown();
    stopQrFallback();
    clearEngineTimer();
    clearStorageTimer();
    statusToken += 1;
    window.removeEventListener('shell-lock-changed', onLockChanged);
    listeners.splice(0).forEach((unlisten) => unlisten());
  };
  window.addEventListener('pagehide', onHide, { once: true });
  window.addEventListener('shell-lock-changed', onLockChanged);
  void Promise.all([
    listen<WaStateEvent>('wa://state', ({ payload }) => {
      if (payload && isWaState(payload.state)) {
        handleState(payload.state, payload.reconnecting === true, payload.history);
      }
    }),
    listen<WaQrEvent>('wa://qr', ({ payload }) => handleQr(payload)),
    listen<WaPairCodeEvent>('wa://pair-code', ({ payload }) => handlePairCode(payload)),
    onWaStorage((state) => applyStorageState(state)),
  ])
    .then((fns) => fns.forEach(addListener))
    .catch(() => setMessage('wa-status', 'No se pudo conectar con WhatsApp.', true));
  retryStorage();
}
