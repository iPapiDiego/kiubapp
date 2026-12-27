import { setupLinkPreviewPreference } from './link-preview-settings';
import { getAppInfo, logoutAndClearData } from '../lib/tauri/app';
import { setupLinuxGraphics } from './linux-graphics';
import { changePin, disablePin, enablePin, lockNow, setLockTimeout } from '../lib/tauri/lock';
import { detectPlatform, getPrimaryModifier } from '../lib/platform';
import type { AppPlatform, LockStatus } from '../types';
import { validPin } from './pin';
import { releaseAllSends, setupUndoSendSetting } from './undo-send';
import { runLogout } from './logout-action';
import { setupNotificationSettings } from './notification-settings';
import { refreshStorageUsage, setupStorageUsage } from './storage-usage';
import { refreshQuickRepliesSettings, setupQuickRepliesSettings } from './quick-replies-settings';
import {
  parseGlassStyle,
  setupGlassPreferences,
  type GlassPreferencesController,
  type GlassStyle,
} from './glass-preferences';
import {
  READ_RECEIPTS_STORAGE_KEY,
  parseReadReceipts,
  publishReadReceipts,
} from './receipts-preference';
import { sectionLabels } from './sections';
import { shortcutSection } from './shortcuts';
import { setupAccentSettings } from './accent-color';
import { setupThemeOptions } from './theme-options';
import { setupTextScalePreference } from './text-scale';
import { withThemeTransition } from './theme-transition';
import {
  parseTheme,
  resolveTheme,
  resolveThemeAttributes,
  themeBackdrop,
  type ThemePreference,
} from './themes';

export { parseTheme, resolveTheme } from './themes';
export type { ResolvedTheme, ThemePreference } from './themes';
export { GLASS_STORAGE_KEY } from './glass-preferences';
export type { GlassStyle } from './glass-preferences';

export const THEME_STORAGE_KEY = 'theme';
export const SPECULAR_STORAGE_KEY = 'specular';
export { READ_RECEIPTS_STORAGE_KEY, parseReadReceipts } from './receipts-preference';

/** Devuelve un estilo de ventana válido; por defecto, translúcido. */
export function parseGlass(value: string | null): GlassStyle {
  return parseGlassStyle(value);
}

/** Los reflejos especulares se guardan como "on"/"off" y están activos por defecto. */
export function parseSpecular(value: string | null): boolean {
  return value !== 'off';
}

/** Normaliza texto para búsquedas sin distinguir mayúsculas ni acentos. */
export function matchesSearch(text: string, query: string): boolean {
  const clean = (value: string): string =>
    value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const needle = clean(query.trim());
  return needle === '' || clean(text).includes(needle);
}

export interface ShortcutEntry {
  label: string;
  keys: [string, string];
}

/** Genera la lista visible de atajos a partir de los atajos reales del shell. */
export function shortcutHelp(platform: AppPlatform): ShortcutEntry[] {
  const modifier = getPrimaryModifier(platform);
  const mac = platform === 'macos';
  const probe = (key: string) => ({
    key,
    metaKey: mac,
    ctrlKey: !mac,
    altKey: false,
    shiftKey: false,
  });
  const entries: ShortcutEntry[] = [];
  for (let key = 1; key <= 9; key += 1) {
    const section = shortcutSection(probe(String(key)), platform);
    if (!section || section === 'settings' || !Object.hasOwn(sectionLabels, section)) continue;
    entries.push({
      label: sectionLabels[section as keyof typeof sectionLabels],
      keys: [modifier, String(key)],
    });
  }
  if (shortcutSection(probe(','), platform) === 'settings') {
    entries.push({ label: sectionLabels.settings, keys: [modifier, ','] });
  }
  return entries;
}

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}

const get = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function setLockMessage(text: string, isError = false): void {
  const message = get('lock-settings-message');
  message.textContent = text;
  message.classList.toggle('text-error', isError);
  message.classList.toggle('text-on-surface-variant', !isError);
}

let status: LockStatus = { enabled: false, locked: false, timeoutMinutes: 5, retryAfterSeconds: 0 };
type Mode = 'enable' | 'change' | 'disable';
let mode: Mode = 'enable';
let step = 0;
let first = '';
let old = '';
let applyStatus: (status: LockStatus) => void = () => {};
let themePref: ThemePreference = 'light';
let specular = true;
let readReceipts = true;
let darkMedia: MediaQueryList | null = null;
let glassController: GlassPreferencesController | null = null;

/** Tema efectivo activo (resuelve «Sistema» con prefers-color-scheme). */
function activeTheme(): string {
  return resolveTheme(themePref, darkMedia?.matches ?? false);
}

/** Refleja el estado actual del bloqueo en los controles. */
export function updateSettings(next: LockStatus): void {
  status = next;
  get<HTMLButtonElement>('pin-toggle').setAttribute('aria-checked', String(next.enabled));
  get<HTMLButtonElement>('pin-change').disabled = !next.enabled;
  get<HTMLButtonElement>('lock-now').disabled = !next.enabled;
  get<HTMLSelectElement>('lock-timeout').disabled = !next.enabled;
  get<HTMLSelectElement>('lock-timeout').value = String(next.timeoutMinutes);
}
function promptPin(): void {
  const dialog = get<HTMLDialogElement>('pin-dialog');
  const input = get<HTMLInputElement>('settings-pin');
  const title =
    mode === 'disable'
      ? 'Introduce tu PIN actual'
      : mode === 'change' && step === 0
        ? 'Introduce tu PIN actual'
        : step === (mode === 'change' ? 2 : 1)
          ? 'Confirma tu nuevo PIN'
          : 'Elige un PIN';
  get('pin-dialog-title').textContent = title;
  input.value = '';
  get('pin-dialog-error').textContent = '';
  if (!dialog.open) dialog.showModal();
  input.focus();
}
function openPin(next: Mode): void {
  mode = next;
  step = 0;
  first = '';
  old = '';
  promptPin();
}
function closePin(): void {
  first = '';
  old = '';
  get<HTMLInputElement>('settings-pin').value = '';
  get<HTMLDialogElement>('pin-dialog').close();
}

function syncThemeButtons(): void {
  document.querySelectorAll<HTMLButtonElement>('[data-theme-option]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.themeOption === themePref));
  });
}

function applyThemeAttributes(): void {
  const prefersDark = darkMedia?.matches ?? false;
  const { theme, scheme } = resolveThemeAttributes(themePref, prefersDark);
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.dataset.scheme = scheme;
  root.dataset.windowBackdrop = themeBackdrop(theme);
  syncThemeButtons();
}

function applyThemePreference(): void {
  withThemeTransition(() => {
    applyThemeAttributes();
    glassController?.applyActiveTheme();
    window.dispatchEvent(new CustomEvent('wa-theme-preference', { detail: themePref }));
  });
}

function applySpecularPreference(): void {
  document.documentElement.dataset.specular = specular ? 'on' : 'off';
  const toggle = document.getElementById('specular-toggle');
  if (toggle) toggle.setAttribute('aria-checked', String(specular));
}

function applyReadReceiptsPreference(): void {
  const toggle = document.getElementById('receipts-toggle');
  if (toggle) toggle.setAttribute('aria-checked', String(readReceipts));
  publishReadReceipts(readReceipts);
}

function setupPreferences(): void {
  const storedTheme = readStored(THEME_STORAGE_KEY);
  themePref = parseTheme(storedTheme);
  if (storedTheme !== null && storedTheme !== themePref) {
    writeStored(THEME_STORAGE_KEY, themePref);
  }
  specular = parseSpecular(readStored(SPECULAR_STORAGE_KEY));
  readReceipts = parseReadReceipts(readStored(READ_RECEIPTS_STORAGE_KEY));
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    darkMedia = window.matchMedia('(prefers-color-scheme: dark)');
    darkMedia.addEventListener('change', () => {
      if (themePref === 'system') applyThemePreference();
    });
  }
  applyThemeAttributes();
  glassController = setupGlassPreferences({ getTheme: activeTheme });
  window.dispatchEvent(new CustomEvent('wa-theme-preference', { detail: themePref }));
  setupThemeOptions((preference) => {
    themePref = preference;
    writeStored(THEME_STORAGE_KEY, themePref);
    applyThemePreference();
  });
  get('specular-toggle').addEventListener('click', () => {
    specular = !specular;
    writeStored(SPECULAR_STORAGE_KEY, specular ? 'on' : 'off');
    applySpecularPreference();
  });
  const receiptsToggle = document.getElementById('receipts-toggle');
  if (receiptsToggle) {
    receiptsToggle.addEventListener('click', () => {
      readReceipts = !readReceipts;
      writeStored(READ_RECEIPTS_STORAGE_KEY, readReceipts ? 'on' : 'off');
      applyReadReceiptsPreference();
    });
  }
  applySpecularPreference();
  applyReadReceiptsPreference();
  setupLinkPreviewPreference();
  setupTextScalePreference();
  setupAccentSettings();
}

function categoryButtons(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>('[data-settings-category]')];
}

function visibleCategories(): HTMLButtonElement[] {
  return categoryButtons().filter((button) => !button.hidden);
}

function selectCategory(id: string): void {
  const buttons = categoryButtons();
  const active = buttons.find((button) => button.dataset.settingsCategory === id);
  if (!active) return;
  buttons.forEach((button) => {
    if (button === active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  document.querySelectorAll<HTMLElement>('[data-settings-section]').forEach((section) => {
    section.hidden = section.dataset.settingsSection !== id;
  });
  const title = document.getElementById('settings-section-title');
  const subtitle = document.getElementById('settings-section-subtitle');
  if (title) title.textContent = active.dataset.title ?? '';
  if (subtitle) subtitle.textContent = active.dataset.subtitle ?? '';
  const scroll = document.getElementById('settings-scroll');
  if (scroll) scroll.scrollTop = 0;
  if (id === 'storage') refreshStorageUsage();
  if (id === 'chats') refreshQuickRepliesSettings();
}

function setupCategories(): void {
  categoryButtons().forEach((button) => {
    button.addEventListener('click', () => selectCategory(button.dataset.settingsCategory ?? ''));
  });
  const list = document.getElementById('settings-categories');
  if (!list) return;
  list.addEventListener('keydown', (event) => {
    if (!(event instanceof KeyboardEvent)) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = visibleCategories();
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) return;
    event.preventDefault();
    const offset = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (current + offset + buttons.length) % buttons.length;
    buttons[next]?.focus();
  });
}

function setupSearch(): void {
  const form = document.getElementById('settings-search-form');
  const input = document.getElementById('settings-search') as HTMLInputElement | null;
  if (!input) return;
  const filter = (): void => {
    let shown = 0;
    categoryButtons().forEach((button) => {
      const haystack = [
        button.textContent ?? '',
        button.dataset.title ?? '',
        button.dataset.subtitle ?? '',
      ].join(' ');
      button.hidden = !matchesSearch(haystack, input.value);
      if (!button.hidden) shown += 1;
    });
    const empty = document.getElementById('settings-no-results');
    if (empty) empty.hidden = shown > 0;
  };
  input.addEventListener('input', filter);
  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const firstVisible = visibleCategories()[0];
    if (firstVisible) {
      selectCategory(firstVisible.dataset.settingsCategory ?? '');
      input.blur();
    }
  });
}

function renderShortcuts(): void {
  const list = document.getElementById('shortcut-list');
  if (!list) return;
  const items = shortcutHelp(detectPlatform()).map((entry) => {
    const item = document.createElement('li');
    item.className = 'flex items-center justify-between gap-gutter-md py-gutter-md';
    const label = document.createElement('span');
    label.className = 'text-body-md text-on-surface';
    label.textContent = entry.label;
    const combo = document.createElement('span');
    combo.className = 'flex items-center gap-gutter-xs';
    entry.keys.forEach((key, index) => {
      if (index > 0) {
        const plus = document.createElement('span');
        plus.className = 'text-body-sm text-on-surface-variant';
        plus.textContent = '+';
        combo.append(plus);
      }
      const kbd = document.createElement('kbd');
      kbd.className =
        'rounded-sm border border-outline-variant glass-tint [--glass-tint-o:55%] px-gutter-sm ' +
        'py-gutter-xs text-mono-sm tabular-nums text-on-surface-variant';
      kbd.textContent = key;
      combo.append(kbd);
    });
    item.append(label, combo);
    return item;
  });
  list.replaceChildren(...items);
}

/** Conecta los controles locales con los comandos nativos. */
export function setupSettings(native: boolean, onStatus: (status: LockStatus) => void): void {
  applyStatus = onStatus;
  updateSettings(status);
  setupPreferences();
  setupNotificationSettings(native);
  setupStorageUsage(native);
  setupUndoSendSetting(get<HTMLSelectElement>('undo-send-delay'));
  setupQuickRepliesSettings();
  setupCategories();
  setupSearch();
  renderShortcuts();
  if (!native) {
    setLockMessage('Disponible en la aplicación de escritorio.');
    ['pin-toggle', 'pin-change', 'lock-now', 'lock-timeout', 'logout'].forEach(
      (id) => {
        get<HTMLButtonElement>(id).disabled = true;
      },
    );
    return;
  }
  void getAppInfo()
    .then((info) => {
      get('app-version').textContent = `${info.name} · ${info.version}`;
      if (info.platform === 'linux') void setupLinuxGraphics(info.version).catch(() => {});
    })
    .catch(() => {
      get('app-version').textContent = 'Versión no disponible';
    });
  get('pin-toggle').addEventListener('click', () => openPin(status.enabled ? 'disable' : 'enable'));
  get('pin-change').addEventListener('click', () => openPin('change'));
  get('pin-cancel').addEventListener('click', closePin);
  get<HTMLDialogElement>('pin-dialog').addEventListener('cancel', () => {
    first = '';
    old = '';
    get<HTMLInputElement>('settings-pin').value = '';
  });
  get('pin-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void submitPin();
  });
  get<HTMLSelectElement>('lock-timeout').addEventListener('change', async (event) => {
    try {
      applyStatus(await setLockTimeout(Number((event.target as HTMLSelectElement).value)));
      setLockMessage('');
    } catch {
      get<HTMLSelectElement>('lock-timeout').value = String(status.timeoutMinutes);
      setLockMessage('No se pudo actualizar el tiempo de bloqueo.', true);
    }
  });
  get('lock-now').addEventListener('click', async () => {
    try {
      await releaseAllSends();
    } catch {
      // Bloquear no puede depender de la red.
    }
    try {
      applyStatus(await lockNow());
    } catch {
      setLockMessage('No se pudo bloquear la aplicación.', true);
    }
  });
  get('logout').addEventListener('click', async () => {
    get('data-message').textContent = '';
    const message = await runLogout(get<HTMLButtonElement>('logout'), logoutAndClearData);
    if (message !== null) get('data-message').textContent = message;
  });
}
async function submitPin(): Promise<void> {
  const input = get<HTMLInputElement>('settings-pin');
  const pin = input.value;
  if (!validPin(pin)) {
    get('pin-dialog-error').textContent = 'Introduce entre 4 y 8 dígitos.';
    return;
  }
  if (mode === 'change' && step === 0) {
    old = pin;
    step++;
    promptPin();
    return;
  }
  if (mode !== 'disable' && step === (mode === 'change' ? 1 : 0)) {
    first = pin;
    step++;
    promptPin();
    return;
  }
  if (mode !== 'disable' && pin !== first) {
    get('pin-dialog-error').textContent = 'Los PIN no coinciden. Inténtalo de nuevo.';
    input.value = '';
    input.focus();
    return;
  }
  const submit =
    get<HTMLButtonElement>('pin-form').querySelector<HTMLButtonElement>('[type=submit]')!;
  submit.disabled = true;
  try {
    const next =
      mode === 'disable'
        ? await disablePin(pin)
        : mode === 'change'
          ? await changePin(old, pin)
          : await enablePin(pin);
    closePin();
    applyStatus(next);
    setLockMessage('');
  } catch {
    get('pin-dialog-error').textContent = status.keyringUnavailable
      ? 'El llavero del sistema no responde. Activa gnome-keyring o KWallet y reinicia la app.'
      : 'No se pudo completar la operación. Comprueba el PIN e inténtalo de nuevo.';
    input.value = '';
    input.focus();
  } finally {
    submit.disabled = false;
  }
}
