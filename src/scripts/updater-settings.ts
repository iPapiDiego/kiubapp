import { isTauriRuntime } from '../lib/platform';
import {
  onUpdaterState,
  updaterCheck,
  updaterClearToken,
  updaterInstall,
  updaterRestart,
  updaterSaveToken,
  updaterSetCheckOnStartup,
  updaterStatus,
} from '../lib/tauri/updater';
import type { UpdaterProgress, UpdaterStatus } from '../types';
import type { UnlistenFn } from '@tauri-apps/api/event';

export const DEFAULT_MANUAL_COMMAND =
  'gh release download -R iPapiDiego/whatsapp-app -p whatsapp.sh --clobber && less whatsapp.sh && bash whatsapp.sh update';

const ERROR_MESSAGES: Record<string, string> = {
  updater_unconfigured: 'Aún no configurada: falta la clave pública de actualizaciones.',
  updater_no_token: 'Añade un permiso de GitHub para buscar actualizaciones.',
  updater_token_invalid: 'El formato del permiso de GitHub no es válido.',
  updater_unauthorized: 'El permiso de GitHub ha caducado o no es válido.',
  updater_forbidden:
    'El permiso de GitHub no tiene acceso a este repositorio (necesita Contents: read).',
  updater_not_found: 'No se encontró ninguna versión publicada.',
  updater_offline: 'Sin conexión. Comprueba tu conexión a Internet e inténtalo de nuevo.',
  updater_invalid_signature:
    'La firma de la actualización no es válida; no se instalará.',
  updater_no_space: 'No hay espacio suficiente para descargar e instalar la actualización.',
  updater_development: 'No se puede instalar desde el modo de desarrollo.',
  updater_not_newer: 'Ya tienes la última versión disponible.',
  updater_deb_manual: 'La versión .deb se actualiza con el comando manual.',
  updater_locked: 'La aplicación está bloqueada.',
  updater_keyring: 'No se pudo acceder al llavero del sistema.',
  updater_invalid_data: 'La respuesta de la actualización no es válida.',
  updater_install_failed: 'No se pudo instalar la actualización.',
  updater_not_ready: 'No hay ninguna actualización instalada lista para reiniciar.',
  updater_busy: 'Hay una operación en curso. Inténtalo cuando termine.',
};

const RETRYABLE = new Set([
  'updater_offline',
  'updater_unauthorized',
  'updater_forbidden',
  'updater_invalid_signature',
  'updater_no_space',
  'updater_invalid_data',
  'updater_install_failed',
  'updater_not_found',
  'updater_busy',
]);

export function updaterErrorCode(error: unknown): string {
  if (typeof error === 'string') return error.trim();
  if (error instanceof Error) return error.message.trim();
  return '';
}

/** Mensaje claro y sin datos sensibles para cada código del actualizador. */
export function updaterErrorMessage(error: unknown): string {
  const code = updaterErrorCode(error);
  return ERROR_MESSAGES[code] ?? 'No se pudo completar la operación.';
}

export function isRetryableUpdaterError(code: string): boolean {
  return RETRYABLE.has(code);
}

/** Sin token y sin clave pública son avisos neutros, no errores. */
export function isNeutralUpdaterNotice(code: string): boolean {
  return code === 'updater_unconfigured' || code === 'updater_no_token';
}

export function shouldDisableCheck(status: UpdaterStatus): boolean {
  return (
    !status.configured ||
    !status.hasToken ||
    ['checking', 'downloading', 'verifying', 'installing', 'ready', 'restarting'].includes(
      status.phase,
    )
  );
}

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
  const ids = ['updater-check', 'updater-install', 'updater-restart', 'updater-retry',
    'updater-token-save', 'updater-token-remove', 'updater-check-startup'];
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

  const neutral = status.error != null && isNeutralUpdaterNotice(status.error.code);
  setHidden('updater-neutral-notice', !neutral);
  setHidden('updater-phase', neutral);
  if (neutral && status.error) {
    setText('updater-neutral-notice', status.error.message);
  } else {
    setText('updater-phase', updaterPhaseText(status));
  }

  const error = neutral ? null : status.error;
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
    install.hidden = !(update && status.phase === 'available' && status.canInstall);
    install.disabled = busy || !status.canInstall;
  }
  const restart = byId<HTMLButtonElement>('updater-restart');
  if (restart) {
    restart.hidden = status.phase !== 'ready';
    restart.disabled = busy;
  }
  const check = byId<HTMLButtonElement>('updater-check');
  if (check) check.disabled = shouldDisableCheck(status);
  const retry = byId<HTMLButtonElement>('updater-retry');
  if (retry) retry.disabled = busy;
  setHidden('updater-token-card', !status.configured);

  setHidden('updater-dev-notice', status.installKind !== 'development');
  setHidden('updater-deb-notice', status.installKind !== 'linuxDeb');
  if (status.installKind === 'linuxDeb') {
    setText('updater-manual-command', status.manualCommand || DEFAULT_MANUAL_COMMAND);
  }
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
}

let current: UpdaterStatus | null = null;
let lastAction: 'check' | 'install' | 'restart' = 'check';
let unlisten: UnlistenFn | null = null;

async function runCheck(): Promise<void> {
  lastAction = 'check';
  setBusyUi(true);
  setText('updater-phase', 'Buscando actualizaciones…');
  try {
    const status = await updaterCheck();
    current = status;
    render(status);
  } catch (error) {
    if (current) render(current);
    else setBusyUi(false);
    showStatusError(error);
  }
}

async function runInstall(): Promise<void> {
  lastAction = 'install';
  setBusyUi(true);
  setText('updater-phase', 'Preparando la actualización…');
  try {
    const status = await updaterInstall();
    current = status;
    render(status);
  } catch (error) {
    if (current) render(current);
    else setBusyUi(false);
    showStatusError(error);
  }
}

async function runRestart(): Promise<void> {
  lastAction = 'restart';
  setBusyUi(true);
  setText('updater-phase', 'Reiniciando…');
  try {
    await updaterRestart();
  } catch (error) {
    if (current) render(current);
    else setBusyUi(false);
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

async function copyCommand(): Promise<void> {
  const command = byId('updater-manual-command')?.textContent?.trim();
  setText('updater-copy-status', '');
  if (!command) return;
  try {
    await navigator.clipboard.writeText(command);
    setText('updater-copy-status', 'Comando copiado.');
  } catch {
    setText('updater-copy-status', 'No se pudo copiar; selecciona el comando.');
  }
}

function setupDemo(): void {
  setBusyUi(true);
  setText('app-version', 'Versión de demostración');
  setText('updater-token-status', 'Disponible en la aplicación de escritorio.');
  setText('updater-phase', 'Disponible en la aplicación de escritorio.');
}

function bindEvents(): void {
  byId('updater-check')?.addEventListener('click', () => void runCheck());
  byId('updater-install')?.addEventListener('click', () => void runInstall());
  byId('updater-restart')?.addEventListener('click', () => void runRestart());
  byId('updater-retry')?.addEventListener('click', runRetry);
  byId('updater-token-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    void saveToken();
  });
  byId('updater-token-remove')?.addEventListener('click', () => void removeToken());
  byId('updater-check-startup')?.addEventListener('click', () => void toggleStartup());
  byId('updater-copy-command')?.addEventListener('click', () => void copyCommand());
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
