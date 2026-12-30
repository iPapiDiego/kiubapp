/** Lógica de la copia de los chats en la interfaz. */
import type { ChatBackupStatus } from '../types/chat-backup';
import type { WaStorageState } from '../types/wa-storage';
import { isCancelledError, normalizeStorageCode, normalizeStorageState } from './storage-gate';

export type BackupActionKind = 'restore' | 'skip';

export interface ChatBackupApi {
  status(): Promise<ChatBackupStatus | null>;
  restore(): Promise<void>;
  skip(): Promise<void>;
  /** Avisa cuando vence la espera del reinicio y la interfaz debe repintarse. */
  onChange?(): void;
}

export interface BackupButton {
  visible: boolean;
  disabled: boolean;
  label: string;
}

/** Botones de la pantalla de error y aviso de fallo, sin datos técnicos. */
export interface BackupGateView {
  restore: BackupButton;
  skip: BackupButton;
  message: string;
  /** Acción en curso o reinicio pendiente; desactiva el resto de botones. */
  busy?: BackupActionKind | null;
}

/** Fila de Ajustes > Almacenamiento. */
export interface BackupSettingsView {
  /** Fecha y tamaño, o que no hay copia. */
  summary: string;
  restore: BackupButton;
  message: string;
  /** Acción en curso o reinicio pendiente. */
  busy?: BackupActionKind | null;
}

export interface ChatBackupController {
  /** Estado recibido de `wa://storage` o de la consulta inicial. */
  setStorage(state: WaStorageState): void;
  setLocked(locked: boolean): void;
  /** Consulta la copia; bloqueada no pregunta y descarta respuestas viejas. */
  refresh(): Promise<void>;
  restore(): Promise<void>;
  skip(): Promise<void>;
  gate(): BackupGateView;
  settings(): BackupSettingsView;
  /** Aviso tras restaurar: se entrega una sola vez y nunca bloqueada. */
  takeNotice(): string | null;
  /** Libera la espera del reinicio si la interfaz se desmonta. */
  dispose(): void;
}

export const BACKUP_RESTORE_LABEL = 'Restaurar copia';
export const BACKUP_SKIP_LABEL = 'Abrir sin copia';
export const BACKUP_RESTORE_BUSY_LABEL = 'Restaurando…';
export const BACKUP_SKIP_BUSY_LABEL = 'Abriendo…';
export const BACKUP_RESTART_WAIT_MS = 60_000;
export const BACKUP_SUMMARY_CHECKING = 'Comprobando…';
export const BACKUP_SUMMARY_ERROR = 'No se pudo comprobar la copia de seguridad.';
export const BACKUP_SUMMARY_NO_COPY = 'Todavía no hay copia de seguridad de tus chats.';
export const BACKUP_SUMMARY_LOCKED = 'Copia no disponible con la app bloqueada.';
export const BACKUP_RESTORE_CONFIRMATION =
  'Se pierde de este equipo lo recibido después de la copia y pueden volver chats vaciados o mensajes borrados.';
export const BACKUP_SKIP_CONFIRMATION =
  'Los chats se abren igual, pero no habrá copia de seguridad de esta actualización.';
export const BACKUP_RESTORE_ERROR = 'No se pudo restaurar la copia. Inténtalo de nuevo.';
export const BACKUP_SKIP_ERROR = 'No se pudo abrir sin copia. Inténtalo de nuevo.';
export const BACKUP_RESTORE_DONE = 'La copia de seguridad se restauró correctamente.';
export const BACKUP_RESTORE_FAILED =
  'No se pudo restaurar la copia de seguridad. Se abrieron tus chats actuales.';

function formatBytes(bytes: number): string {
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

function formatCopyDate(seconds: number): string {
  try {
    return new Intl.DateTimeFormat('es-ES', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(seconds * 1000));
  } catch {
    return new Date(seconds * 1000).toISOString().slice(0, 10);
  }
}

function sanitizeStatus(source: ChatBackupStatus | null): ChatBackupStatus | null {
  if (!source || typeof source !== 'object') return null;
  const created = Number(source.created_at);
  const bytes = Number(source.bytes);
  if (!Number.isFinite(created) || created <= 0 || !Number.isFinite(bytes) || bytes <= 0) return null;
  return { created_at: created, bytes };
}

const button = (
  visible: boolean,
  disabled: boolean,
  label: string,
): BackupButton => ({ visible, disabled, label });

function sameStorage(a: WaStorageState, b: WaStorageState): boolean {
  return a.phase === b.phase && a.code === b.code && a.restore === b.restore;
}

export function createChatBackup(api: ChatBackupApi): ChatBackupController {
  let storage: WaStorageState = { phase: 'starting' };
  let copy: ChatBackupStatus | null = null;
  let copyState: 'unknown' | 'checking' | 'ready' | 'error' = 'unknown';
  let locked = true;
  let restorePending: Promise<void> | null = null;
  let skipPending: Promise<void> | null = null;
  let pendingRestart: BackupActionKind | null = null;
  let restartTimer: ReturnType<typeof setTimeout> | undefined;
  let refreshId = 0;
  let storageRevision = 0;
  let actionMessage = '';
  let pendingNotice: string | null = null;
  let lastRestore: 'done' | 'failed' | null = null;
  let disposed = false;

  const errorCode = (): string | null => {
    if (storage.phase !== 'error' && storage.phase !== 'key_error') return null;
    return normalizeStorageCode(storage.code);
  };
  const busyKind = (): BackupActionKind | null => {
    if (restorePending) return 'restore';
    if (skipPending) return 'skip';
    return pendingRestart;
  };

  function clearRestartWait(): void {
    if (restartTimer !== undefined) {
      clearTimeout(restartTimer);
      restartTimer = undefined;
    }
    pendingRestart = null;
  }

  function holdRestart(kind: BackupActionKind): void {
    if (disposed || locked) return;
    clearRestartWait();
    pendingRestart = kind;
    restartTimer = setTimeout(() => {
      restartTimer = undefined;
      pendingRestart = null;
      if (!disposed) api.onChange?.();
    }, BACKUP_RESTART_WAIT_MS);
    const timer = restartTimer as unknown as { unref?: () => void };
    if (typeof timer?.unref === 'function') timer.unref();
  }

  function startAction(
    kind: BackupActionKind,
    call: () => Promise<void>,
    errorText: string,
  ): Promise<void> {
    if (locked || busyKind() !== null) return Promise.resolve();
    actionMessage = '';
    const startedRevision = storageRevision;
    const promise = (async () => {
      let accepted = false;
      try {
        let pending: Promise<void>;
        try {
          pending = call();
        } catch (error) {
          pending = Promise.reject(error);
        }
        await pending;
        accepted = true;
      } catch (error) {
        if (!isCancelledError(error)) actionMessage = errorText;
      } finally {
        if (kind === 'restore') restorePending = null;
        else skipPending = null;
      }
      if (accepted && !disposed && !locked && storageRevision === startedRevision) {
        holdRestart(kind);
      }
    })();
    if (kind === 'restore') restorePending = promise;
    else skipPending = promise;
    return promise;
  }

  function setStorage(state: WaStorageState): void {
    const normalized = normalizeStorageState(state);
    const changed = !sameStorage(storage, normalized);
    storage = normalized;
    // Cualquier estado nuevo del almacén libera la espera del reinicio.
    clearRestartWait();
    if (changed) {
      storageRevision += 1;
      actionMessage = '';
      copy = null;
      copyState = 'unknown';
    }
    if (normalized.phase === 'ready' && normalized.restore) {
      if (lastRestore !== normalized.restore) {
        lastRestore = normalized.restore;
        pendingNotice = normalized.restore === 'done' ? BACKUP_RESTORE_DONE : BACKUP_RESTORE_FAILED;
      }
    } else {
      lastRestore = null;
    }
  }

  function setLocked(next: boolean): void {
    if (locked === next) return;
    locked = next;
    refreshId += 1;
    clearRestartWait();
    copy = null;
    copyState = 'unknown';
    if (locked) actionMessage = '';
  }

  async function refresh(): Promise<void> {
    if (locked || disposed) return;
    const id = ++refreshId;
    const revision = storageRevision;
    copy = null;
    copyState = 'checking';
    try {
      const raw = await api.status();
      if (disposed || locked || id !== refreshId || revision !== storageRevision) return;
      copy = sanitizeStatus(raw);
      copyState = 'ready';
    } catch {
      if (disposed || locked || id !== refreshId || revision !== storageRevision) return;
      copy = null;
      copyState = 'error';
    }
  }

  const restore = (): Promise<void> => {
    if (locked || copy === null) return Promise.resolve();
    if (restorePending) return restorePending;
    if (busyKind() !== null) return Promise.resolve();
    const code = errorCode();
    if (code === 'backup_failed' || code === 'no_space') return Promise.resolve();
    return startAction('restore', () => api.restore(), BACKUP_RESTORE_ERROR);
  };

  const skip = (): Promise<void> => {
    const code = errorCode();
    if (locked || (code !== 'backup_failed' && code !== 'no_space')) return Promise.resolve();
    if (skipPending) return skipPending;
    if (busyKind() !== null) return Promise.resolve();
    return startAction('skip', () => api.skip(), BACKUP_SKIP_ERROR);
  };

  function gate(): BackupGateView {
    const code = errorCode();
    const unlocked = !locked;
    const current = busyKind();
    const isBusy = current !== null;
    const canSkip = unlocked && (code === 'backup_failed' || code === 'no_space');
    const canRestore = unlocked && code === 'corrupt' && copy !== null;
    return {
      restore: button(
        canRestore,
        isBusy || !unlocked,
        current === 'restore' ? BACKUP_RESTORE_BUSY_LABEL : BACKUP_RESTORE_LABEL,
      ),
      skip: button(
        canSkip,
        isBusy || !unlocked,
        current === 'skip' ? BACKUP_SKIP_BUSY_LABEL : BACKUP_SKIP_LABEL,
      ),
      message: actionMessage,
      busy: current,
    };
  }

  function settings(): BackupSettingsView {
    const current = busyKind();
    const isBusy = current !== null;
    const blocked = errorCode() === 'backup_failed' || errorCode() === 'no_space';
    let summary: string;
    if (locked) {
      summary = BACKUP_SUMMARY_LOCKED;
    } else if (copy) {
      summary = `Copia del ${formatCopyDate(copy.created_at)} · ${formatBytes(copy.bytes)}`;
    } else if (copyState === 'error') {
      summary = BACKUP_SUMMARY_ERROR;
    } else if (copyState === 'ready') {
      summary = BACKUP_SUMMARY_NO_COPY;
    } else {
      summary = BACKUP_SUMMARY_CHECKING;
    }
    const canRestore = !locked && copy !== null && !isBusy && !blocked;
    return {
      summary,
      restore: button(
        true,
        !canRestore,
        current === 'restore' ? BACKUP_RESTORE_BUSY_LABEL : BACKUP_RESTORE_LABEL,
      ),
      message: actionMessage,
      busy: current,
    };
  }

  function takeNotice(): string | null {
    if (locked || pendingNotice === null) return null;
    const notice = pendingNotice;
    pendingNotice = null;
    return notice;
  }

  function dispose(): void {
    disposed = true;
    refreshId += 1;
    clearRestartWait();
  }

  return {
    setStorage,
    setLocked,
    refresh,
    restore,
    skip,
    gate,
    settings,
    takeNotice,
    dispose,
  };
}
