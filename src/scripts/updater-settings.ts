import { isTauriRuntime } from '../lib/platform';
import {
  onUpdaterState,
  updaterCheck,
  updaterClearToken,
  updaterInstall,
  updaterOpenReleasePage,
  updaterRestart,
  updaterSaveToken,
  updaterSetAutoUpdate,
  updaterSetCheckOnStartup,
  updaterStatus,
} from '../lib/tauri/updater';
import {
  isNeutralUpdaterNotice,
  isRetryableUpdaterError,
  updaterErrorCode,
  updaterErrorMessage,
} from './updater-messages';
import { announceReady } from './updater-ready-toast';
import { shouldDisableCheck, updaterView, type UpdaterView } from './updater-view';
import type { UpdaterProgress, UpdaterStatus } from '../types';
import type { UnlistenFn } from '@tauri-apps/api/event';

export { isNeutralUpdaterNotice, isRetryableUpdaterError, updaterErrorCode, updaterErrorMessage };
export { shouldDisableCheck };

export function formatUpdaterDate(timestamp: number | null | undefined): string {
  if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) return 'Nunca';
  try {
    return new Intl.DateTimeFormat('es-ES', { dateStyle: 'medium', timeStyle: 'short' }).format(
      new Date(timestamp),
    );
  } catch {
    return 'Nunca';
  }
}

export function updaterProgressPercent(progress: UpdaterProgress | null): number | null {
  if (!progress) return null;
  if (progress.percent != null) return Math.max(0, Math.min(100, Math.round(progress.percent)));
  if (!progress.total || progress.total <= 0) return null;
  return Math.max(0, Math.min(100, Math.round((progress.downloaded / progress.total) * 100)));
}

export function updaterPhaseText(status: UpdaterStatus): string {
  switch (status.phase) {
    case 'unconfigured':
      return 'Aún no configurada.';
    case 'checking':
      return 'Buscando actualizaciones…';
    case 'upToDate':
      return 'Tienes la última versión disponible.';
    case 'available':
      return 'Hay una versión nueva disponible.';
    case 'downloading':
      return 'Descargando actualización…';
    case 'verifying':
      return 'Comprobando la firma de la actualización…';
    case 'installing':
      return 'Instalando actualización…';
    case 'ready':
      return 'Actualización instalada. Reinicia para aplicarla.';
    case 'restarting':
      return 'Reiniciando…';
    case 'error':
      return 'No se pudo completar la operación.';
    default:
      return 'Listo para buscar actualizaciones.';
  }
}

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}
function setText(id: string, text: string): void {
  const element = byId(id);
  if (element) element.textContent = text;
}
function setHidden(id: string, hidden: boolean): void {
  const element = byId(id);
  if (element) element.hidden = hidden;
}
function setDisabled(id: string, disabled: boolean): void {
  const element = byId<HTMLButtonElement>(id);
  if (element) element.disabled = disabled;
}
function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const format = (value: number, digits: number) =>
    new Intl.NumberFormat('es-ES', { maximumFractionDigits: digits }).format(value);
  if (bytes < 1024 * 1024) return `${format(bytes / 1024, 0)} KB`;
  return `${format(bytes / (1024 * 1024), 1)} MB`;
}
function ensureDot(selector: string, id: string, absolute: boolean): void {
  if (document.getElementById(id)) return;
  const host = document.querySelector<HTMLElement>(selector);
  if (!host) return;
  const dot = document.createElement('span');
  dot.id = id;
  dot.dataset.updaterDot = 'true';
  dot.setAttribute('aria-hidden', 'true');
  dot.hidden = true;
  dot.className = absolute
    ? 'pointer-events-none absolute right-0.5 top-0.5 h-2.5 w-2.5 rounded-full border-2 border-surface-container-lowest bg-tertiary'
    : 'ml-auto h-2.5 w-2.5 shrink-0 rounded-full bg-tertiary';
  host.append(dot);
}
function setupDots(): void {
  ensureDot("#nav-rail [data-section='settings']", 'updater-rail-dot', true);
  ensureDot('[data-settings-category="about"]', 'updater-about-dot', false);
}
function setDots(show: boolean): void {
  for (const id of ['updater-rail-dot', 'updater-about-dot']) {
    const dot = byId(id);
    if (dot) dot.hidden = !show;
  }
}
function setBusyUi(busy: boolean): void {
  const ids = ['updater-check', 'updater-recheck', 'updater-install', 'updater-restart', 'updater-retry',
    'updater-token-save', 'updater-token-remove', 'updater-check-startup', 'updater-auto'];
  for (const id of ids) setDisabled(id, busy);
}
function showStatusError(error: unknown): void {
  const code = updaterErrorCode(error);
  const message = updaterErrorMessage(error);
  if (isNeutralUpdaterNotice(code)) {
    setText('updater-neutral-notice', message);
    setHidden('updater-neutral-notice', false);
    setHidden('updater-error', true);
    setHidden('updater-phase', true);
    return;
  }
  setText('updater-error-text', message);
  setHidden('updater-error', false);
  const retry = byId<HTMLButtonElement>('updater-retry');
  if (retry) retry.hidden = !isRetryableUpdaterError(code);
}
function renderCheck(check: UpdaterView['check']): void {
  const button = byId<HTMLButtonElement>('updater-check');
  if (!button) return;
  button.hidden = !check.visible;
  button.disabled = check.disabled;
  button.textContent = check.label;
  button.dataset.action = check.action;
}
function renderView(view: UpdaterView): void {
  renderCheck(view.check);
  setText('updater-open-release', view.release.label);
  setHidden('updater-release-row', !view.release.visible);
  setHidden('updater-last-check', !view.showLastCheck);
  setHidden('updater-startup-block', !view.showStartup);
  setText('updater-startup-hint', view.startupHint);
  setHidden('updater-dev-notice', !view.showDevNotice);
  setHidden('updater-deb-notice', !view.showDebNotice);
  setHidden('updater-auto-block', !view.auto.visible);
  setText('updater-auto-hint', view.auto.hint);
  const auto = byId<HTMLButtonElement>('updater-auto');
  if (auto) {
    auto.setAttribute('aria-checked', String(view.auto.checked));
    auto.disabled = view.auto.disabled;
  }
  setText('updater-auto-notice', view.autoNotice ?? '');
  setHidden('updater-auto-notice', view.autoNotice == null);
  setHidden('updater-token-card', !view.showToken);
  setHidden('updater-recheck', !view.showRecheck);
  setText('updater-token-notice', view.tokenNotice ?? '');
  setHidden('updater-token-notice', view.tokenNotice == null);
}
function openAboutSettings(): void {
  document.querySelector<HTMLElement>("#nav-rail [data-section='settings']")?.click();
  document.querySelector<HTMLElement>('[data-settings-category="about"]')?.click();
}
async function toggleAuto(): Promise<void> {
  const toggle = byId<HTMLButtonElement>('updater-auto');
  if (!toggle) return;
  const next = toggle.getAttribute('aria-checked') !== 'true';
  toggle.setAttribute('aria-checked', String(next));
  try {
    current = await updaterSetAutoUpdate(next);
    render(current);
  } catch (error) {
    toggle.setAttribute('aria-checked', String(!next));
    showStatusError(error);
  }
}
/** Botón apagado con el texto de la operación mientras Rust no informa de la fase. */
function startBusy(label: string): void {
  setBusyUi(true);
  setText('updater-check', label);
  setText('updater-phase', label);
}
/** Sin estado previo (no se pudo leer) deja el botón como al abrir. */
function endBusy(): void {
  if (current) return render(current);
  setBusyUi(false);
  setText('updater-check', 'Buscar actualizaciones');
}
function focusToken(): void {
  const input = byId<HTMLInputElement>('updater-token-input');
  if (!input) return;
  const details = byId<HTMLDetailsElement>('updater-token-details');
  if (details) details.open = true;
  input.scrollIntoView({ block: 'center' });
  input.focus();
}

function renderProgress(status: UpdaterStatus): void {
  const progress = status.progress;
  const visible =
    progress != null || ['downloading', 'verifying', 'installing'].includes(status.phase);
  setHidden('updater-progress-wrap', !visible);
  if (!visible) return;
  const bar = byId('updater-progress');
  const fill = byId('updater-progress-fill');
  const percent = updaterProgressPercent(progress);
  const phaseLabel =
    status.phase === 'verifying'
      ? 'Comprobando la firma'
      : status.phase === 'installing'
        ? 'Instalando'
        : 'Descargando';
  if (bar) {
    bar.setAttribute('aria-busy', String(status.phase === 'downloading'));
    if (percent != null) {
      bar.setAttribute('aria-valuenow', String(percent));
      bar.setAttribute('aria-valuetext', `${phaseLabel} ${percent} %`);
    } else {
      bar.removeAttribute('aria-valuenow');
      bar.setAttribute('aria-valuetext', `${phaseLabel} actualización`);
    }
  }
  if (fill) {
    fill.style.width = percent != null ? `${percent}%` : status.phase === 'verifying' || status.phase === 'installing' ? '100%' : '0%';
  }
  let label = `${phaseLabel}…`;
  if (percent != null) {
    label = `${phaseLabel} ${percent} %`;
    if (progress) {
      label += ` · ${formatBytes(progress.downloaded)}`;
      if (progress.total) label += ` de ${formatBytes(progress.total)}`;
    }
  }
  setText('updater-progress-label', label);
}

function render(status: UpdaterStatus): void {
  const busy = ['checking', 'downloading', 'verifying', 'installing', 'restarting'].includes(
    status.phase,
  );
  setText('app-version', `Versión ${status.currentVersion}`);
  setText('updater-last-check', `Última búsqueda: ${formatUpdaterDate(status.lastCheckedAt)}`);

  const view = updaterView(status);
  // Sin clave, la línea de la vista ya lo explica: no se repite el aviso neutro.
  const neutral =
    status.configured && status.error != null && isNeutralUpdaterNotice(status.error.code);
  setHidden('updater-neutral-notice', !neutral);
  setHidden('updater-phase', neutral);
  if (neutral && status.error) {
    setText('updater-neutral-notice', status.error.message);
  } else {
    setText('updater-phase', view.phaseText ?? updaterPhaseText(status));
  }

  const error = neutral || !status.configured ? null : status.error;
  setHidden('updater-error', !error);
  if (error) {
    setText('updater-error-text', error.message);
    const retry = byId<HTMLButtonElement>('updater-retry');
    if (retry) retry.hidden = busy || !isRetryableUpdaterError(error.code);
  }

  const update = status.update;
  const showUpdate = Boolean(update) && !['idle', 'unconfigured', 'upToDate'].includes(status.phase);
  setHidden('updater-update', !showUpdate);
  if (update) {
    setText(
      'updater-update-title',
      status.phase === 'ready'
        ? `Versión ${update.version} instalada`
        : `Nueva versión ${update.version} disponible`,
    );
    setText('updater-update-notes', update.notes.trim() || 'Sin notas para esta versión.');
  }
  const install = byId<HTMLButtonElement>('updater-install');
  if (install) {
    install.hidden = !view.install.visible;
    install.textContent = view.install.label;
    install.disabled = busy || !status.canInstall;
  }
  const restart = byId<HTMLButtonElement>('updater-restart');
  if (restart) {
    restart.hidden = status.phase !== 'ready';
    restart.disabled = busy;
  }
  renderView(view);
  const retry = byId<HTMLButtonElement>('updater-retry');
  if (retry) retry.disabled = busy;
  renderProgress(status);

  const toggle = byId<HTMLButtonElement>('updater-check-startup');
  if (toggle) {
    toggle.setAttribute('aria-checked', String(status.checkOnStartup));
    toggle.disabled = busy;
  }
  setText(
    'updater-token-status',
    status.hasToken ? 'Permiso guardado en este equipo.' : 'No hay permiso guardado.',
  );
  setDisabled('updater-token-remove', busy || !status.hasToken);
  setDisabled('updater-token-save', busy);
  setDots(Boolean(status.update));
  if (status.phase === 'ready' && status.update) {
    announceReady(status.update.version, openAboutSettings);
  }
}

let current: UpdaterStatus | null = null;
let lastAction: 'check' | 'install' | 'restart' = 'check';
let unlisten: UnlistenFn | null = null;

async function runCheck(): Promise<void> {
  lastAction = 'check';
  startBusy('Buscando actualizaciones…');
  try {
    const status = await updaterCheck();
    current = status;
    render(status);
  } catch (error) {
    endBusy();
    showStatusError(error);
  }
}

async function runInstall(): Promise<void> {
  lastAction = 'install';
  startBusy('Preparando la actualización…');
  try {
    const status = await updaterInstall();
    current = status;
    render(status);
  } catch (error) {
    endBusy();
    showStatusError(error);
  }
}

async function runRestart(): Promise<void> {
  lastAction = 'restart';
  startBusy('Reiniciando…');
  try {
    await updaterRestart();
  } catch (error) {
    endBusy();
    showStatusError(error);
  }
}

function runRetry(): void {
  if (lastAction === 'install') void runInstall();
  else if (lastAction === 'restart') void runRestart();
  else void runCheck();
}

async function saveToken(): Promise<void> {
  const input = byId<HTMLInputElement>('updater-token-input');
  if (!input) return;
  setText('updater-token-message', '');
  const token = input.value.trim();
  if (!token) {
    setText('updater-token-message', 'Escribe un permiso de GitHub.');
    input.focus();
    return;
  }
  setDisabled('updater-token-save', true);
  setDisabled('updater-token-remove', true);
  try {
    const status = await updaterSaveToken(token);
    input.value = '';
    current = status;
    render(status);
  } catch (error) {
    setText('updater-token-message', updaterErrorMessage(error));
    if (current) render(current);
  } finally {
    setDisabled('updater-token-save', false);
    if (current) setDisabled('updater-token-remove', !current.hasToken);
  }
}

async function removeToken(): Promise<void> {
  setText('updater-token-message', '');
  setDisabled('updater-token-save', true);
  setDisabled('updater-token-remove', true);
  try {
    const status = await updaterClearToken();
    const input = byId<HTMLInputElement>('updater-token-input');
    if (input) input.value = '';
    current = status;
    render(status);
  } catch (error) {
    setText('updater-token-message', updaterErrorMessage(error));
    if (current) render(current);
  } finally {
    setDisabled('updater-token-save', false);
    if (current) setDisabled('updater-token-remove', !current.hasToken);
  }
}

async function toggleStartup(): Promise<void> {
  const toggle = byId<HTMLButtonElement>('updater-check-startup');
  if (!toggle) return;
  const next = toggle.getAttribute('aria-checked') !== 'true';
  toggle.setAttribute('aria-checked', String(next));
  try {
    const status = await updaterSetCheckOnStartup(next);
    current = status;
    render(status);
  } catch (error) {
    toggle.setAttribute('aria-checked', String(!next));
    showStatusError(error);
  }
}

async function openReleasePage(): Promise<void> {
  setText('updater-release-status', '');
  try {
    await updaterOpenReleasePage();
  } catch {
    setText('updater-release-status', 'No se pudo abrir el navegador.');
  }
}

function setupDemo(): void {
  setBusyUi(true);
  setText('app-version', 'Versión de demostración');
  setText('updater-token-status', 'Disponible en la aplicación de escritorio.');
  setText('updater-phase', 'Disponible en la aplicación de escritorio.');
}

function bindEvents(): void {
  byId('updater-check')?.addEventListener('click', (event) => {
    if ((event.currentTarget as HTMLElement).dataset.action === 'configure') focusToken();
    else void runCheck();
  });
  byId('updater-recheck')?.addEventListener('click', () => void runCheck());
  byId('updater-install')?.addEventListener('click', () => void runInstall());
  byId('updater-restart')?.addEventListener('click', () => void runRestart());
  byId('updater-retry')?.addEventListener('click', runRetry);
  byId('updater-token-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    void saveToken();
  });
  byId('updater-token-remove')?.addEventListener('click', () => void removeToken());
  byId('updater-auto')?.addEventListener('click', () => void toggleAuto());
  byId('updater-check-startup')?.addEventListener('click', () => void toggleStartup());
  byId('updater-open-release')?.addEventListener('click', () => void openReleasePage());
}

async function initUpdaterSettings(): Promise<void> {
  if (!byId('settings-section-about')) return;
  setupDots();
  bindEvents();
  if (!isTauriRuntime()) {
    setupDemo();
    return;
  }
  try {
    unlisten = await onUpdaterState((status) => {
      current = status;
      render(status);
    });
    window.addEventListener('pagehide', () => unlisten?.(), { once: true });
  } catch {
    unlisten = null;
  }
  try {
    const status = await updaterStatus();
    current = status;
    render(status);
  } catch (error) {
    showStatusError(error);
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => void initUpdaterSettings(), { once: true });
  } else {
    void initUpdaterSettings();
  }
}
