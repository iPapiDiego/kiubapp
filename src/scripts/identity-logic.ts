/** Reglas y estado de la interfaz para el nombre y el icono; Rust vuelve a validarlas. */
import type { AppIdentity } from '../types/identity';

const HIDDEN = /[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/u;

/** Id de la opción «Tu imagen» y del icono propio en `AppIdentity.icon`. */
export const CUSTOM_ICON = 'custom';
/** Duración de la confirmación breve tras aplicar un cambio. */
export const CONFIRM_MS = 2200;

export function nameError(raw: string): string | null {
  const name = raw.trim();
  if (!name || [...name].length > 30 || HIDDEN.test(name)) {
    return 'El nombre debe tener entre 1 y 30 caracteres visibles.';
  }
  return null;
}

export function customIconUrl(bytes: number[] | null): string | null {
  if (!bytes) return null;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/png;base64,${btoa(binary)}`;
}

export function hasCustomIcon(identity: Pick<AppIdentity, 'customIcon'>): boolean {
  return customIconUrl(identity.customIcon) !== null;
}

function errorText(error: unknown): string {
  if (typeof error === 'string' && error.trim()) return error.trim();
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return 'No se pudo aplicar el cambio.';
}

/** Operaciones de identidad que la pantalla necesita; en pruebas se sustituyen. */
export interface IdentityApi {
  get(): Promise<AppIdentity>;
  setName(name: string): Promise<AppIdentity>;
  setIcon(icon: string): Promise<AppIdentity>;
  pickIcon(): Promise<AppIdentity>;
  reset(): Promise<AppIdentity>;
  onChanged(handler: (identity: AppIdentity) => void): Promise<() => void>;
}

export interface IdentitySnapshot {
  identity: AppIdentity | null;
  busy: boolean;
  error: string;
  status: string;
}

export interface IdentityTimers {
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(id: unknown): void;
}

export interface IdentityModel {
  snapshot(): IdentitySnapshot;
  subscribe(listener: (snapshot: IdentitySnapshot) => void): () => void;
  hydrate(identity: AppIdentity): void;
  receive(identity: AppIdentity): void;
  saveName(raw: string): Promise<boolean>;
  chooseIcon(icon: string): Promise<boolean>;
  pickIcon(): Promise<boolean>;
  reset(): Promise<boolean>;
  dispose(): void;
}

const defaultTimers: IdentityTimers = {
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** Estado de la tarjeta: un solo cambio a la vez, respuestas viejas ignoradas y aviso breve. */
export function createIdentityModel(api: IdentityApi, timers: IdentityTimers = defaultTimers): IdentityModel {
  let identity: AppIdentity | null = null;
  let busy = false;
  let stale = false;
  let error = '';
  let status = '';
  let timer: unknown = null;
  let disposed = false;
  const listeners = new Set<(snapshot: IdentitySnapshot) => void>();

  const snapshot = (): IdentitySnapshot => ({ identity, busy, error, status });
  const emit = () => {
    const current = snapshot();
    for (const listener of [...listeners]) listener(current);
  };
  const cancelTimer = () => {
    if (timer !== null) timers.clearTimer(timer);
    timer = null;
  };
  const clearStatus = () => {
    cancelTimer();
    status = '';
  };
  const showStatus = (text: string) => {
    clearStatus();
    status = text;
    const shown = text;
    timer = timers.setTimer(() => {
      timer = null;
      if (!disposed && status === shown) {
        status = '';
        emit();
      }
    }, CONFIRM_MS);
  };

  function run(action: () => Promise<AppIdentity>, confirmation: string): Promise<boolean> {
    if (busy) return Promise.resolve(false);
    busy = true;
    stale = false;
    error = '';
    clearStatus();
    emit();
    return action().then(
      (next) => {
        busy = false;
        if (!stale) identity = next;
        stale = false;
        error = '';
        showStatus(confirmation);
        emit();
        return true;
      },
      (cause: unknown) => {
        busy = false;
        stale = false;
        clearStatus();
        error = errorText(cause);
        emit();
        return false;
      },
    );
  }

  return {
    snapshot,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hydrate(next) {
      if (identity !== null) return;
      identity = next;
      emit();
    },
    receive(next) {
      // Un evento del backend mientras hay una petición en vuelo la deja obsoleta.
      if (busy) stale = true;
      identity = next;
      emit();
    },
    saveName(raw) {
      if (busy) return Promise.resolve(false);
      const invalid = nameError(raw);
      if (invalid) {
        error = invalid;
        clearStatus();
        emit();
        return Promise.resolve(false);
      }
      return run(() => api.setName(raw), 'Nombre guardado.');
    },
    chooseIcon(icon) {
      if (!icon) return Promise.resolve(false);
      const confirmation = icon === CUSTOM_ICON ? 'Tu imagen está en uso.' : 'Icono aplicado.';
      return run(() => api.setIcon(icon), confirmation);
    },
    pickIcon() {
      return run(api.pickIcon, 'Imagen aplicada.');
    },
    reset() {
      return run(api.reset, 'Nombre e icono originales restaurados.');
    },
    dispose() {
      disposed = true;
      cancelTimer();
      listeners.clear();
    },
  };
}
