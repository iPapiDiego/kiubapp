/**
 * Retención temporal de textos antes de entregarlos al sidecar.
 * Sin imports de Svelte ni Tauri: solo reloj inyectable y almacenamiento local.
 */
export const UNDO_SEND_STORAGE_KEY = 'undo-send';
export const UNDO_BUTTON_LABEL = 'Deshacer';
export const undoSendLabel = (seconds: number): string => `Enviando en ${seconds} s`;

/** Ajuste guardado: `off` = apagado, ausente o inválido = 5 s. */
export function parseUndoSend(value: string | null): 0 | 5 | 10 | 20 {
  if (value === 'off') return 0;
  if (value === '10') return 10;
  if (value === '20') return 20;
  return 5;
}

/** Se lee en cada envío; sin `localStorage` (pruebas/SSR) el deshacer queda apagado. */
export function undoSendDelay(): number {
  if (typeof localStorage === 'undefined') return 0;
  try {
    return parseUndoSend(localStorage.getItem(UNDO_SEND_STORAGE_KEY));
  } catch {
    return 5;
  }
}

/** Conecta el selector de Ajustes > Chats con la preferencia local. */
export function setupUndoSendSetting(select: Pick<HTMLSelectElement, 'value' | 'addEventListener'> | null): void {
  if (!select) return;
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(UNDO_SEND_STORAGE_KEY);
  } catch {
    // Sin acceso al almacenamiento se muestra el valor por defecto.
  }
  select.value = String(parseUndoSend(stored) || 'off');
  select.addEventListener('change', () => {
    try {
      localStorage.setItem(UNDO_SEND_STORAGE_KEY, select.value);
    } catch {
      // Sin persistencia no se guarda el cambio: el envío relee la preferencia guardada.
    }
  });
}

export function isUndoShortcut(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  platform: string,
): boolean {
  if (event.key.toLowerCase() !== 'z' || event.altKey || event.shiftKey) return false;
  return platform === 'macos'
    ? event.metaKey && !event.ctrlKey
    : event.ctrlKey && !event.metaKey;
}

export interface UndoClock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const realClock: UndoClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms) as unknown,
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
};
let clock: UndoClock = realClock;

/** Reloj inyectable para pruebas; `null` restaura el reloj real. */
export function setUndoClock(value: UndoClock | null): void {
  clock = value ?? realClock;
}

/** Reloj compartido por los plazos de envío (deshacer y espera de vista previa). */
export function sendNow(): number { return clock.now(); }
export function sendSetTimeout(fn: () => void, ms: number): unknown { return clock.setTimeout(fn, ms); }
export function sendClearTimeout(handle: unknown): void { clock.clearTimeout(handle); }

export interface HoldControl { cancelled: boolean }
export type HoldDeliver = (control?: HoldControl) => unknown;

interface HeldSend {
  end: number;
  timer: unknown;
  deliver: HoldDeliver;
  revert: () => void;
}

/** Espera máxima de «Bloquear ahora» a que lo retenido llegue a waSendText. */
export const LOCK_RELEASE_TIMEOUT_MS = 300;

/** Un único envío retenido por chat. */
const held = new Map<string, HeldSend>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/** Avisa cuando cambia la cuenta atrás de cualquier chat; devuelve la baja. */
export function onUndoChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function take(jid: string): HeldSend | undefined {
  const item = held.get(jid);
  if (!item) return undefined;
  held.delete(jid);
  clock.clearTimeout(item.timer);
  return item;
}

function arm(jid: string, item: HeldSend): void {
  const remaining = item.end - clock.now();
  if (remaining <= 0) {
    void releaseSend(jid);
    return;
  }
  item.timer = clock.setTimeout(() => {
    if (held.get(jid) !== item) return;
    if (clock.now() >= item.end) {
      void releaseSend(jid);
      return;
    }
    notify();
    arm(jid, item);
  }, Math.min(1000, remaining));
}

/**
 * Retiene un envío durante `seconds`; otro envío en el mismo chat libera antes el anterior.
 * `deliver` se llama al vencer o al liberar; `revert` al deshacer.
 */
export function holdSend(jid: string, seconds: number, deliver: HoldDeliver, revert: () => void): void {
  void releaseSend(jid);
  if (seconds <= 0) {
    deliver();
    return;
  }
  const item: HeldSend = { end: clock.now() + seconds * 1000, timer: null, deliver, revert };
  held.set(jid, item);
  arm(jid, item);
  notify();
}

function release(jid: string, control?: HoldControl): unknown {
  const item = take(jid);
  if (!item) return undefined;
  notify();
  return item.deliver(control);
}

/** Entrega ya el envío retenido del chat; idempotente. */
export function releaseSend(jid: string): unknown {
  return release(jid);
}

/**
 * Bloqueo inmediato: entrega lo retenido y espera como mucho 300 ms a que haya
 * llegado a waSendText (no a su respuesta). Lo que siga en la cola se cancela.
 */
export async function releaseAllSends(): Promise<void> {
  const jobs: { result: unknown; control: HoldControl }[] = [];
  for (const jid of [...held.keys()]) {
    const control: HoldControl = { cancelled: false };
    try {
      jobs.push({ result: release(jid, control), control });
    } catch {
      // Si una entrega falla al arrancar, no frena el bloqueo.
    }
  }
  if (jobs.length === 0) return;
  await new Promise<void>((done) => {
    let finished = false;
    let timer: ReturnType<typeof setTimeout>;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done();
    };
    timer = setTimeout(() => {
      for (const job of jobs) job.control.cancelled = true;
      finish();
    }, LOCK_RELEASE_TIMEOUT_MS);
    void Promise.allSettled(jobs.map((job) => Promise.resolve(job.result))).then(finish, finish);
  });
}

/** Deshace el envío retenido del chat si aún no se ha entregado. */
export function undoSend(jid: string): boolean {
  const item = take(jid);
  if (!item) return false;
  item.revert();
  notify();
  return true;
}

export function pendingUndo(jid: string): { seconds: number } | null {
  const item = held.get(jid);
  if (!item) return null;
  return { seconds: Math.max(1, Math.ceil((item.end - clock.now()) / 1000)) };
}

/** Descarta los envíos retenidos sin entregarlos ni devolverlos al cuadro. */
export function dropSends(): void {
  const keys = [...held.keys()];
  for (const jid of keys) take(jid);
  if (keys.length > 0) notify();
}
