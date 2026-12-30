import type { WaStorageCode, WaStorageState } from '../types/wa-storage';

/** Fase que muestra la pantalla de almacenamiento. */
export type StorageGateKind = 'hidden' | 'migrating' | 'error';

/** Textos visibles de la pantalla, ya sin datos técnicos ni rutas. */
export interface StorageGateCopy {
  title: string;
  explanation: string;
  action: string;
  /** Solo en códigos de clave: qué implica «Vincular de nuevo». */
  recovery?: string;
}

/** Todo lo que la tarjeta necesita para pintarse y anunciarse con accesibilidad. */
export interface StorageGateView extends StorageGateCopy {
  kind: StorageGateKind;
  visible: boolean;
  /** Código corto permitido, para pedir ayuda; solo existe en errores. */
  code?: WaStorageCode;
  role: 'status' | 'alert' | null;
  retryLabel: string;
  retrying: boolean;
  /** Solo con key_missing, key o key_invalid: ofrece «Vincular de nuevo». */
  canStartOver: boolean;
  startOverLabel: string;
  startingOver: boolean;
}

/** Códigos conocidos; cualquier otro valor recibido se trata como `other`. */
export const STORAGE_CODES: readonly WaStorageCode[] = [
  'keyring_unavailable',
  'key_missing',
  'key',
  'key_invalid',
  'no_space',
  'backup_failed',
  'corrupt',
  'conflict',
  'busy',
  'other',
];

/** Códigos en los que la clave no se puede usar y se puede ofrecer empezar de cero. */
const RECOVERY_CODES: ReadonlySet<WaStorageCode> = new Set([
  'key_missing',
  'key',
  'key_invalid',
]);

export const STORAGE_MIGRATING_COPY: StorageGateCopy = {
  title: 'Protegiendo tus chats…',
  explanation:
    'Se hace una sola vez y puede tardar unos minutos. No cierres la aplicación mientras termina.',
  action: '',
};

const KEY_COPY: StorageGateCopy = {
  title: 'No se pudo abrir la clave de tus chats',
  explanation:
    'La clave guardada en el llavero del sistema ya no está o no abre tus chats. No se ha borrado nada: tus datos siguen guardados en este equipo.',
  action:
    'Comprueba que el llavero del sistema esté disponible y pulsa Reintentar. Si la clave no se puede recuperar, puedes pulsar Vincular de nuevo.',
  recovery:
    'Vincular de nuevo no borra nada: aparta los chats antiguos en una carpeta y empieza de cero. Los chats apartados no se podrán leer salvo que se recupere la clave del llavero, y después tendrás que escanear el código QR para vincular WhatsApp. Se te pedirá confirmación.',
};

const KEY_INVALID_COPY: StorageGateCopy = {
  title: 'La clave guardada no es válida',
  explanation:
    'La clave que hay en el llavero del sistema no sirve para abrir tus chats. No se ha borrado nada: tus datos siguen guardados en este equipo.',
  action:
    'Revisa el llavero del sistema y pulsa Reintentar. Si la clave no se puede recuperar, puedes pulsar Vincular de nuevo.',
  recovery: KEY_COPY.recovery!,
};

export const STORAGE_GATE_COPY: Record<WaStorageCode, StorageGateCopy> = {
  keyring_unavailable: {
    title: 'No se pudo acceder al llavero del sistema',
    explanation:
      'La aplicación necesita el llavero del sistema para abrir tus chats, pero ahora mismo no responde o está bloqueado. No se ha borrado nada.',
    action:
      'Desbloquea o activa el llavero del sistema y pulsa Reintentar. En macOS es el Llavero; en Linux, gnome-keyring o KWallet.',
  },
  key_missing: { ...KEY_COPY },
  key: { ...KEY_COPY },
  key_invalid: { ...KEY_INVALID_COPY },
  no_space: {
    title: 'No hay espacio suficiente',
    explanation:
      'No hay espacio libre en el disco para preparar tus chats o su copia de seguridad, así que no se ha cambiado nada.',
    action:
      'Libera espacio en el disco y pulsa Reintentar. Los chats originales siguen intactos. Si solo falta sitio para la copia de seguridad, puedes abrir sin copia.',
  },
  backup_failed: {
    title: 'No se pudo completar la copia de seguridad',
    explanation:
      'No se pudo completar la copia de seguridad. Tus chats siguen guardados en este equipo.',
    action:
      'Pulsa Reintentar para volver a intentarlo. También puedes abrir sin copia de seguridad: los chats se abren igual, pero no habrá copia de seguridad de esta actualización.',
  },
  corrupt: {
    title: 'Tus chats guardados parecen dañados',
    explanation:
      'La aplicación no puede abrir los datos guardados sin riesgo de perder información. No se ha borrado nada.',
    action:
      'Pulsa Reintentar para volver a comprobarlo. Si hay una copia de seguridad disponible, pulsa Restaurar copia. Si el aviso continúa, no borres nada y pide ayuda indicando el código de abajo.',
  },
  conflict: {
    title: 'Hay dos copias de tus chats',
    explanation:
      'Se han encontrado dos copias de los chats y la aplicación no sabe cuál es la correcta. Para no perder datos, no toca ninguna de las dos.',
    action:
      'Cierra cualquier otra ventana de la aplicación que esté abierta y pulsa Reintentar. Si el aviso continúa, no borres nada y pide ayuda indicando el código de abajo.',
  },
  busy: {
    title: 'Los chats se están usando en este momento',
    explanation:
      'Otra parte de la aplicación está usando los chats y todavía no se pueden abrir. No se ha borrado nada.',
    action:
      'Espera unos segundos y pulsa Reintentar. Si el aviso continúa, cierra la aplicación y vuelve a abrirla.',
  },
  other: {
    title: 'No se pudieron abrir tus chats',
    explanation:
      'Ha ocurrido un problema inesperado al preparar o abrir tus chats. No se ha borrado nada.',
    action: 'Pulsa Reintentar. Si el aviso continúa, pide ayuda indicando el código de abajo.',
  },
};

/** Estado de bloqueo leído del shell y de la pantalla de bloqueo (regla única). */
export interface StorageLockState {
  locked: boolean;
  lockKeyringAlert: boolean;
}

/** Lee el bloqueo y el aviso de llavero ya pintados por el shell y la pantalla de bloqueo. */
export function readStorageLockState(root: Document = document): StorageLockState {
  const explicitUnlocked = root.documentElement?.dataset?.locked === 'false';
  const lockScreen = root.getElementById('lock-screen');
  const keyring = root.getElementById('lock-keyring-error');
  const lockKeyringAlert = Boolean(keyring && !keyring.hidden);
  const lockVisible = lockScreen ? !lockScreen.hidden : !explicitUnlocked;
  return { locked: !explicitUnlocked || lockVisible || lockKeyringAlert, lockKeyringAlert };
}

export const STORAGE_START_OVER_LABEL = 'Vincular de nuevo';
export const STORAGE_RETRY_ERROR = 'No se pudo reintentar. Inténtalo de nuevo.';
export const STORAGE_START_OVER_ERROR = 'No se pudo iniciar la vinculación. Inténtalo de nuevo.';
export const STORAGE_STILL_BLOCKED = 'Sigue sin poder abrirse.';
/** busy y other se reintentan solos en Rust: esperan 3 s antes de tapar la app. */
export const STORAGE_AUTO_RETRY_DELAY_MS = 3000;
/** Tiempo máximo con los botones ocupados esperando el siguiente evento. */
export const STORAGE_ACTION_WAIT_MS = 20_000;

const HIDDEN_COPY: StorageGateCopy = { title: '', explanation: '', action: '' };

/** Convierte un código desconocido o ausente en `other` para no mostrar texto arbitrario. */
export function normalizeStorageCode(code: unknown): WaStorageCode {
  return typeof code === 'string' && (STORAGE_CODES as readonly string[]).includes(code)
    ? (code as WaStorageCode)
    : 'other';
}

/** Valida el estado recibido por IPC antes de guardarlo o pintarlo. */
export function normalizeStorageState(raw: unknown): WaStorageState {
  if (!raw || typeof raw !== 'object') return { phase: 'starting' };
  const { phase, code, restore } = raw as { phase?: unknown; code?: unknown; restore?: unknown };
  if (phase === 'ready') {
    if (restore === 'done' || restore === 'failed') return { phase: 'ready', restore };
    return { phase: 'ready' };
  }
  if (phase === 'starting') return { phase };
  if (phase === 'migrating') return { phase: 'migrating' };
  if (phase === 'error' || phase === 'key_error') {
    return { phase, code: normalizeStorageCode(code) };
  }
  return { phase: 'starting' };
}

/** Indica si el código permite ofrecer «Vincular de nuevo» además de «Reintentar». */
export function canStartOver(code: WaStorageCode | undefined): boolean {
  return code !== undefined && RECOVERY_CODES.has(normalizeStorageCode(code));
}

/** busy y other se reintentan solos en Rust y suelen durar poco. */
export function isAutoRetryState(state: WaStorageState): boolean {
  if (state.phase !== 'error' && state.phase !== 'key_error') return false;
  const code = normalizeStorageCode(state.code);
  return code === 'busy' || code === 'other';
}

/** El diálogo nativo de confirmación se canceló: no es un error para la persona. */
export function isCancelledError(error: unknown): boolean {
  const cancelled = (value: unknown): boolean => {
    if (typeof value !== 'string') return false;
    const text = value.trim().toLowerCase();
    return text === 'cancelled' || text.startsWith('cancelled:') || text.startsWith('cancelled ');
  };
  if (cancelled(error)) return true;
  if (error && typeof error === 'object') {
    const record = error as { code?: unknown; message?: unknown };
    return record.code === 'cancelled' || cancelled(record.code) || cancelled(record.message);
  }
  return false;
}

export interface StorageGateOptions {
  /** La pantalla de bloqueo (PIN o aviso de llavero) tiene prioridad. */
  locked: boolean;
  /** El aviso de llavero de la pantalla de bloqueo ya está visible. */
  lockKeyringAlert: boolean;
  /** Hay un reintento en curso. */
  retrying: boolean;
  /** Hay una solicitud de «Vincular de nuevo» en curso. */
  startingOver?: boolean;
  /** Ya pasaron los 3 s de espera si el estado es busy u other. */
  autoRetryElapsed?: boolean;
}

function hiddenView(): StorageGateView {
  return {
    kind: 'hidden',
    visible: false,
    ...HIDDEN_COPY,
    role: null,
    retryLabel: 'Reintentar',
    retrying: false,
    canStartOver: false,
    startOverLabel: STORAGE_START_OVER_LABEL,
    startingOver: false,
  };
}

/** Calcula la vista de la pantalla: oculta en arranque normal, estado o error. */
export function storageGateView(
  state: WaStorageState,
  options: StorageGateOptions,
): StorageGateView {
  if (options.locked || options.lockKeyringAlert) return hiddenView();
  const startingOver = options.startingOver === true;
  if (isAutoRetryState(state) && options.autoRetryElapsed !== true) return hiddenView();
  if (state.phase === 'migrating') {
    return {
      kind: 'migrating',
      visible: true,
      ...STORAGE_MIGRATING_COPY,
      role: 'status',
      retryLabel: '',
      retrying: false,
      canStartOver: false,
      startOverLabel: STORAGE_START_OVER_LABEL,
      startingOver: false,
    };
  }
  if (state.phase === 'error' || state.phase === 'key_error') {
    const code = normalizeStorageCode(state.code);
    const recovering = canStartOver(code);
    return {
      kind: 'error',
      visible: true,
      ...STORAGE_GATE_COPY[code],
      code,
      role: 'alert',
      retryLabel: options.retrying ? 'Reintentando…' : 'Reintentar',
      retrying: options.retrying,
      canStartOver: recovering,
      startOverLabel: STORAGE_START_OVER_LABEL,
      startingOver: recovering && startingOver,
    };
  }
  return hiddenView();
}
