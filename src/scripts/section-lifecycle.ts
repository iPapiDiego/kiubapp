import { isTauriRuntime } from '../lib/platform';
import { onSaverChange } from './background-saver';
import { canShowData, shellReady } from './data-state';

/** No se toma de media-data para no arrastrar sus estados de Svelte. */
function isShellReady(): boolean {
  if (!isTauriRuntime()) return true;
  const data = document.documentElement.dataset;
  return shellReady(data.locked, data.waState);
}

/**
 * Vida de los datos en memoria de una sección. Las vistas se montan una sola vez y
 * conservan lo cargado, así que volver a ellas no pide nada ni muestra carga. Aquí
 * se decide cuándo soltarlo y cuándo releerlo por detrás.
 */
export interface SectionDataOptions {
  section: string;
  /** Bloqueo: suelta todo, incluido lo que el usuario tenía a medias. */
  release: () => void;
  /** Ahorro: suelta solo lo que se puede volver a leer; filtros y selección siguen. */
  unload: () => void;
  /** Hay un borrador, envío, visor o llamada a medias: el ahorro no la toca. */
  busy?: () => boolean;
  /** Vuelve a leer lo que soltó el ahorro en segundo plano. */
  restore?: () => unknown;
  /** Relee por detrás al entrar; no debe vaciar lo que ya se ve. */
  revalidate?: () => unknown;
  isReady?: () => boolean;
  target?: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  onSaver?: (listener: (saving: boolean) => void) => () => void;
  queue?: (task: () => unknown) => void;
}

let chain: Promise<unknown> = Promise.resolve();

/** Ejecuta las tareas de una en una y en huecos libres; WebKit no tiene requestIdleCallback. */
export function queueWhenIdle(task: () => unknown): void {
  const idle = (): Promise<void> => new Promise((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 500 });
    else setTimeout(resolve, 50);
  });
  chain = chain.then(idle).then(task).catch(() => {});
}

export function watchSectionData(options: SectionDataOptions): {
  stop: () => void;
  /** Soltada por el ahorro: los eventos de fondo no deben volver a llenarla. */
  isReleased: () => boolean;
} {
  const ready = options.isReady ?? isShellReady;
  const target = options.target ?? window;
  const queue = options.queue ?? queueWhenIdle;
  /** La sección elegida, aunque Ajustes esté encima. */
  let current = false;
  let active = false;
  let saverOn = false;
  let released = false;
  let stopped = false;

  function restore(): unknown {
    if (stopped || saverOn || !released || !ready()) return;
    released = false;
    return options.restore?.();
  }
  const onLock = (event: Event): void => {
    // Al desbloquear, la recarga llega por onAccountChange: no debe verla como soltada.
    released = false;
    if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) options.release();
  };
  // Sin sesión las vistas ya se vacían; lo que venga después es de otra carga.
  const onState = (event: Event): void => {
    const state = (event as CustomEvent<{ state?: unknown }>).detail?.state;
    if (typeof state === 'string' && !canShowData(state)) released = false;
  };
  const onView = (event: Event): void => {
    const detail = (event as CustomEvent<{ section?: string; panel?: string }>).detail;
    current = detail?.section === options.section;
    const next = current && detail?.panel === 'whatsapp';
    const entered = next && !active;
    active = next;
    if (!entered || !ready()) return;
    if (released) restore();
    else options.revalidate?.();
  };
  const stopSaver = (options.onSaver ?? onSaverChange)((saving) => {
    saverOn = saving;
    if (saving) {
      // La sección abierta se conserva, igual que el chat abierto.
      if (current || !ready() || options.busy?.()) return;
      released = true;
      options.unload();
    } else if (released) {
      queue(restore);
    }
  });
  target.addEventListener('shell-lock-changed', onLock);
  target.addEventListener('wa-state-change', onState);
  target.addEventListener('shell-view-changed', onView);
  return {
    isReleased: () => released,
    stop: () => {
      stopped = true;
      stopSaver();
      target.removeEventListener('shell-lock-changed', onLock);
      target.removeEventListener('wa-state-change', onState);
      target.removeEventListener('shell-view-changed', onView);
    },
  };
}
