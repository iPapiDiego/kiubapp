import type { Message } from '../types/wa';

/** Clave local de la preferencia de visualización de confirmaciones de lectura. */
export const READ_RECEIPTS_STORAGE_KEY = 'read-receipts';
/** Evento de ventana que sincroniza la preferencia entre los islotes de la UI. */
export const READ_RECEIPTS_CHANGE_EVENT = 'wa-read-receipts-preference';

/** Devuelve si se muestran los ticks de «visto»; activado salvo "off". */
export function parseReadReceipts(value: string | null): boolean {
  return value !== 'off';
}

/**
 * Estado efectivo de los ticks: con las confirmaciones desactivadas, «read»
 * se muestra como «delivered» (gris) para no distinguir lo leído.
 */
export function visibleReceiptStatus(
  status: Message['status'],
  showReadReceipts: boolean,
): Message['status'] {
  return status === 'read' && !showReadReceipts ? 'delivered' : status;
}

/** Lee la preferencia guardada; si localStorage no está disponible, queda activada. */
export function readReadReceipts(): boolean {
  try {
    if (typeof localStorage === 'undefined') return true;
    return parseReadReceipts(localStorage.getItem(READ_RECEIPTS_STORAGE_KEY));
  } catch {
    return true;
  }
}

/** Guarda la preferencia local de visualización como "on" u "off". */
export function writeReadReceipts(enabled: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(READ_RECEIPTS_STORAGE_KEY, enabled ? 'on' : 'off');
  } catch {
    // Sin almacenamiento disponible se mantiene el comportamiento por defecto.
  }
}

/** Notifica a los componentes montados el nuevo estado de la preferencia. */
export function publishReadReceipts(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<boolean>(READ_RECEIPTS_CHANGE_EVENT, { detail: enabled }));
}

/**
 * Suscribe un componente a los cambios de la preferencia (evento local y entre
 * ventanas). Devuelve la función de limpieza para onMount/onDestroy.
 */
export function subscribeReadReceipts(listener: (enabled: boolean) => void): () => void {
  if (typeof window === 'undefined') {
    listener(true);
    return () => {};
  }
  listener(readReadReceipts());
  const onChange = (event: Event): void => {
    const detail = (event as CustomEvent<boolean | undefined>).detail;
    listener(typeof detail === 'boolean' ? detail : readReadReceipts());
  };
  const onStorage = (event: StorageEvent): void => {
    if (event.key === READ_RECEIPTS_STORAGE_KEY) listener(parseReadReceipts(event.newValue));
  };
  window.addEventListener(READ_RECEIPTS_CHANGE_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(READ_RECEIPTS_CHANGE_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
}
