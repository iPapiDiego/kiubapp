import { listen } from '@tauri-apps/api/event';
import { clearAppCache, storageUsage } from '../lib/tauri/app';
import type { StorageUsage } from '../types';
import { onSaverChange } from './background-saver';
import { createStaleValue } from './stale-value';

export type StorageKindId = 'photos' | 'videos' | 'audios' | 'documents' | 'others';
export type StorageViewState = 'loading' | 'error' | 'empty' | 'ready';

export const STORAGE_KINDS = [
  { id: 'photos', label: 'Fotos', field: 'photosBytes' },
  { id: 'videos', label: 'Vídeos', field: 'videosBytes' },
  { id: 'audios', label: 'Audios', field: 'audiosBytes' },
  { id: 'documents', label: 'Documentos', field: 'documentsBytes' },
  { id: 'others', label: 'Otros (stickers)', field: 'othersBytes' },
] as const;

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
export const DEFAULT_STORAGE_LIMIT = 10 * GIB;

/** Datos de ejemplo de la demo: 1,2 GB usados de 10 GB, con desglose. */
export const DEMO_STORAGE_USAGE: StorageUsage = {
  usedBytes: 1200 * MIB,
  limitBytes: DEFAULT_STORAGE_LIMIT,
  photosBytes: 720 * MIB,
  videosBytes: 340 * MIB,
  audiosBytes: 90 * MIB,
  documentsBytes: 40 * MIB,
  othersBytes: 10 * MIB,
  chatsSessionBytes: 86 * MIB,
};

/** Formatea bytes en español con coma decimal y unidades binarias. */
export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  if (unit === 0) return `${Math.round(value)} B`;
  const rounded = value >= 100 ? Math.round(value) : Math.round(value * 10) / 10;
  const text = Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace('.', ',');
  return `${text} ${units[unit]}`;
}

function readNumber(data: Partial<StorageUsage>, key: keyof StorageUsage): number {
  const value = data[key];
  if (value === undefined) return 0;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) throw new Error('usage');
  return number;
}

/** Valida la respuesta del comando nativo; lanza si llega corrupta. */
export function sanitizeStorageUsage(raw: unknown): StorageUsage {
  if (!raw || typeof raw !== 'object') throw new Error('usage');
  const data = raw as Partial<StorageUsage>;
  const limitBytes = readNumber(data, 'limitBytes');
  const usedBytes = readNumber(data, 'usedBytes');
  if (limitBytes <= 0) throw new Error('usage');
  return {
    usedBytes,
    limitBytes,
    photosBytes: readNumber(data, 'photosBytes'),
    videosBytes: readNumber(data, 'videosBytes'),
    audiosBytes: readNumber(data, 'audiosBytes'),
    documentsBytes: readNumber(data, 'documentsBytes'),
    othersBytes: readNumber(data, 'othersBytes'),
    chatsSessionBytes: readNumber(data, 'chatsSessionBytes'),
  };
}

export interface StorageSegment {
  id: StorageKindId;
  label: string;
  bytes: number;
  text: string;
  /** Proporción 0..1 dentro de lo usado (para el ancho del segmento). */
  share: number;
}

export interface StorageView {
  state: StorageViewState;
  usedLabel: string;
  limitLabel: string;
  summary: string;
  buttonLabel: string;
  chatsLabel: string;
  percent: number;
  usedBytes: number;
  limitBytes: number;
  segments: StorageSegment[];
  canClear: boolean;
}

/** Calcula textos y estado accesible de Almacenamiento sin tocar el DOM. */
export function storageView(
  usage: StorageUsage | null,
  status: StorageViewState = usage ? 'ready' : 'loading',
  busy = false,
): StorageView {
  const segments = (current: StorageUsage | null, ready: boolean): StorageSegment[] =>
    STORAGE_KINDS.map(({ id, label, field }) => {
      const bytes = current ? current[field] : 0;
      const used = current?.usedBytes ?? 0;
      return {
        id,
        label,
        bytes,
        text: ready ? formatStorageBytes(bytes) : '—',
        share: ready && used > 0 ? Math.min(1, bytes / used) : 0,
      };
    });
  if (status === 'error' || status === 'loading' || !usage) {
    const failed = status === 'error';
    return {
      state: failed ? 'error' : 'loading',
      usedLabel: failed ? '—' : 'Calculando…',
      limitLabel: formatStorageBytes(DEFAULT_STORAGE_LIMIT),
      summary: failed ? 'Uso no disponible' : 'Calculando…',
      buttonLabel: 'Borrar caché',
      chatsLabel: failed ? 'Chats y sesión: —' : 'Chats y sesión: calculando…',
      percent: 0,
      usedBytes: 0,
      limitBytes: DEFAULT_STORAGE_LIMIT,
      segments: segments(null, false),
      canClear: false,
    };
  }
  const used = Math.max(0, usage.usedBytes);
  const limit = usage.limitBytes > 0 ? usage.limitBytes : DEFAULT_STORAGE_LIMIT;
  const percent = Math.min(100, Math.max(0, (used / limit) * 100));
  const usedLabel = formatStorageBytes(used);
  const limitLabel = formatStorageBytes(limit);
  const empty = used <= 0;
  return {
    state: empty ? 'empty' : 'ready',
    usedLabel,
    limitLabel,
    summary: `${usedLabel} de ${limitLabel}`,
    buttonLabel: empty
      ? 'Borrar caché'
      : busy
        ? 'Borrando…'
        : `Borrar caché (${usedLabel})`,
    chatsLabel: `Chats y sesión: ${formatStorageBytes(usage.chatsSessionBytes)}`,
    percent,
    usedBytes: used,
    limitBytes: limit,
    segments: segments({ ...usage, usedBytes: used, limitBytes: limit }, true),
    canClear: !empty && !busy,
  };
}

export function storageConfirmText(usage: StorageUsage): string {
  return (
    `Se borrarán ${formatStorageBytes(usage.usedBytes)} de caché. ` +
    'No se eliminarán tus chats ni se cerrará la sesión; las fotos se volverán a descargar al abrirlas.'
  );
}

export function storageClearedMessage(freedBytes: number): string {
  return `Se liberaron ${formatStorageBytes(freedBytes)}.`;
}

const byId = <T extends HTMLElement>(id: string): T | null =>
  document.getElementById(id) as T | null;

let activeRefresh: (() => void) | null = null;

/** Recarga el uso; la llama Ajustes al entrar en Almacenamiento. */
export function refreshStorageUsage(): void {
  activeRefresh?.();
}

/** Conecta Almacenamiento con el comando nativo (o datos de ejemplo en la demo). */
export function setupStorageUsage(native: boolean): void {
  const section = document.getElementById('settings-section-storage');
  if (!section) return;
  let demoUsage: StorageUsage = { ...DEMO_STORAGE_USAGE };
  let usage: StorageUsage | null = null;
  let status: StorageViewState = 'loading';
  let busy = false;
  let message = '';
  let messageError = false;
  let requestId = 0;

  const fetchUsage = (): Promise<StorageUsage> =>
    native
      ? storageUsage().then(sanitizeStorageUsage)
      : Promise.resolve(sanitizeStorageUsage(demoUsage));

  function render(): void {
    const view = storageView(usage, status, busy);
    section!.dataset.storageState = view.state;
    const root = byId<HTMLElement>('storage-usage');
    if (root) root.dataset.storageState = view.state;
    const summary = byId<HTMLElement>('storage-usage-summary');
    if (summary) summary.textContent = view.summary;
    const chats = byId<HTMLElement>('storage-chats');
    if (chats) chats.textContent = view.chatsLabel;
    const progress = byId<HTMLElement>('storage-progress');
    if (progress) {
      progress.setAttribute('aria-valuenow', String(Math.round(view.percent)));
      progress.setAttribute('aria-valuetext', view.summary);
      progress.setAttribute('aria-busy', String(view.state === 'loading'));
    }
    const fill = byId<HTMLElement>('storage-progress-fill');
    if (fill) fill.style.width = `${view.state === 'ready' || view.state === 'empty' ? view.percent : 0}%`;
    const empty = byId<HTMLElement>('storage-empty');
    if (empty) empty.hidden = view.state !== 'empty';
    const error = byId<HTMLElement>('storage-error');
    if (error) error.hidden = view.state !== 'error';
    const breakdown = byId<HTMLElement>('storage-breakdown');
    if (breakdown) breakdown.hidden = view.state === 'error' || view.state === 'loading';
    for (const segment of view.segments) {
      const amount = byId<HTMLElement>(`storage-${segment.id}`);
      if (amount) amount.textContent = segment.text;
      const bar = document.querySelector<HTMLElement>(`[data-storage-segment="${segment.id}"]`);
      if (bar) {
        bar.hidden = segment.bytes <= 0 || view.state === 'loading' || view.state === 'error';
        bar.style.width = `${segment.share * 100}%`;
        bar.title = `${segment.label}: ${segment.text}`;
      }
    }
    const button = byId<HTMLButtonElement>('clear-cache');
    if (button) {
      button.textContent = view.buttonLabel;
      button.disabled = !view.canClear;
    }
    const live = byId<HTMLElement>('storage-message');
    if (live) {
      live.textContent = message;
      live.classList.toggle('text-error', messageError);
      live.classList.toggle('text-on-surface-variant', !messageError);
    }
  }

  const latest = createStaleValue(fetchUsage);

  /** Enseña el último uso conocido mientras lo vuelve a medir. */
  async function load(keepMessage = false): Promise<void> {
    const id = ++requestId;
    if (!keepMessage) {
      message = '';
      messageError = false;
    }
    busy = false;
    usage = latest.peek();
    status = usage ? (usage.usedBytes > 0 ? 'ready' : 'empty') : 'loading';
    render();
    try {
      const next = await latest.refresh();
      if (id !== requestId || !next) return;
      usage = next;
      status = next.usedBytes > 0 ? 'ready' : 'empty';
      render();
    } catch {
      if (id !== requestId || latest.peek()) return;
      usage = null;
      status = 'error';
      render();
    }
  }

  const dialog = byId<HTMLDialogElement>('storage-confirm-dialog');
  const confirmText = byId<HTMLElement>('storage-confirm-text');
  function closeDialog(): void {
    if (!dialog) return;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }
  function openConfirm(): void {
    if (!usage || busy || status !== 'ready') return;
    if (confirmText) confirmText.textContent = storageConfirmText(usage);
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    byId<HTMLButtonElement>('storage-confirm-cancel')?.focus();
  }
  async function clearNow(): Promise<void> {
    if (!usage || busy) return;
    const before = usage.usedBytes;
    closeDialog();
    busy = true;
    render();
    try {
      if (native) await clearAppCache();
      else {
        demoUsage = {
          ...demoUsage,
          usedBytes: 0,
          photosBytes: 0,
          videosBytes: 0,
          audiosBytes: 0,
          documentsBytes: 0,
          othersBytes: 0,
        };
      }
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('wa-storage-cleared'));
      }
    } catch {
      busy = false;
      message = 'No se pudo borrar la caché.';
      messageError = true;
      render();
      return;
    }
    busy = false;
    const id = ++requestId;
    // Lo medido antes del borrado ya no vale.
    latest.clear();
    status = 'loading';
    message = '';
    messageError = false;
    render();
    try {
      const next = await latest.refresh();
      if (id !== requestId || !next) return;
      usage = next;
      status = next.usedBytes > 0 ? 'ready' : 'empty';
      const freed = Math.max(0, before - next.usedBytes);
      message = storageClearedMessage(freed || before);
      messageError = false;
    } catch {
      if (id !== requestId) return;
      usage = null;
      status = 'error';
      message = storageClearedMessage(before);
      messageError = false;
    }
    render();
  }

  activeRefresh = () => {
    void load(false);
  };

  byId<HTMLButtonElement>('clear-cache')?.addEventListener('click', openConfirm);
  byId<HTMLButtonElement>('storage-retry')?.addEventListener('click', () => {
    void load(false);
  });
  byId<HTMLButtonElement>('storage-confirm-cancel')?.addEventListener('click', closeDialog);
  byId<HTMLButtonElement>('storage-confirm-clear')?.addEventListener('click', () => {
    void clearNow();
  });
  dialog?.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeDialog();
  });
  dialog?.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog();
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('shell-lock-changed', (event) => {
      if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked === false) return;
      requestId += 1;
      latest.clear();
      usage = null;
      status = 'loading';
    });
    onSaverChange((saving) => { if (saving) latest.clear(); });
    window.addEventListener('shell-view-changed', (event) => {
      const panel = (event as CustomEvent<{ panel?: string }>).detail?.panel;
      const locked = document.documentElement.dataset.locked === 'true';
      if (panel === 'settings' && !section.hidden && !locked) activeRefresh?.();
    });
    if (native) {
      void listen('wa://media-cache-cleared', () => {
        latest.clear();
        if (!section.hidden) void load(true);
      }).catch(() => {});
    }
  }
  render();
}
