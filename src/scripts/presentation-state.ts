/**
 * Reglas puras del modo presentación. La interfaz guarda una copia local
 * (`presentation`) para aplicarla antes del primer pintado; Rust guarda la suya
 * para los avisos del sistema. Si no coinciden, manda lo privado.
 */
import type { AppPlatform } from '../types';
import type { PresentationSnapshot } from '../types/presentation';

export const PRESENTATION_KEY = 'presentation';
export const PRESENTATION_ATTR = 'data-presentation';
export const PRESENTATION_EVENT = 'wa-presentation-change';

export const PRESENTATION_ERROR_START =
  'No se pudo comprobar el estado de los avisos. El modo presentación sigue activo; pulsa Apagar para intentarlo de nuevo.';
export const PRESENTATION_ERROR_ON =
  'No se pudieron ocultar los avisos del sistema. La interfaz sigue tapada; pulsa Apagar y vuelve a intentarlo.';
export const PRESENTATION_ERROR_OFF =
  'No se pudo apagar: los avisos siguen sin mostrar datos y la interfaz sigue tapada. Inténtalo de nuevo.';

/** El valor guardado solo está activo con el texto exacto `on`. */
export function parsePresentation(value: string | null): boolean {
  return value === 'on';
}

export function presentationValue(active: boolean): string {
  return active ? 'on' : 'off';
}

/** Cmd+Shift+P en macOS; Ctrl+Shift+P en el resto. No roba otras combinaciones. */
export function isPresentationShortcut(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  platform: AppPlatform,
): boolean {
  const primary =
    platform === 'macos'
      ? event.metaKey && !event.ctrlKey
      : event.ctrlKey && !event.metaKey;
  return primary && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'p';
}

export interface PresentationStartDecision {
  active: boolean;
  writeLocal: boolean;
  syncRust: boolean;
  error: string | null;
}

/**
 * Decide el estado al arrancar. `remote` es la copia de Rust; `null` significa
 * que Rust no respondió. Cualquier duda o desacuerdo deja el modo activo.
 */
export function reconcilePresentationStart(
  local: boolean,
  remote: boolean | null,
): PresentationStartDecision {
  if (remote === null) {
    return {
      active: true,
      writeLocal: !local,
      syncRust: true,
      error: PRESENTATION_ERROR_START,
    };
  }
  if (local || remote) {
    // Se vuelve a confirmar con Rust también si ambos coinciden: así se retiran
    // avisos que hubieran quedado entregados de una ejecución anterior.
    return {
      active: true,
      writeLocal: !local,
      syncRust: true,
      error: null,
    };
  }
  return { active: false, writeLocal: false, syncRust: false, error: null };
}

export interface PresentationDeps {
  readLocal: () => boolean;
  writeLocal: (active: boolean) => void;
  apply: (active: boolean) => void;
  readRemote: () => Promise<boolean>;
  writeRemote: (active: boolean) => Promise<boolean>;
  notify: (snapshot: PresentationSnapshot) => void;
}

/** Límite de cada llamada a Rust; al vencer se trata como fallo (gana lo privado). */
export const RUST_TIMEOUT_MS = 3000;

export interface PresentationControllerOptions {
  /** Solo para pruebas; en la app son 3000 ms. */
  rustTimeoutMs?: number;
}

function timed<T>(run: () => Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('rust-timeout')), ms);
    let started: Promise<T>;
    try {
      started = Promise.resolve(run());
    } catch (error) {
      clearTimeout(timer);
      reject(error);
      return;
    }
    started.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/**
 * Controlador del modo presentación. Encender tapa la interfaz en la misma
 * pulsación (sin esperar a Rust); solo las llamadas a Rust van en cola, cada una
 * con un límite de 3 s. Apagar espera siempre a que Rust confirme. Una lectura
 * inicial tardía nunca pisa lo que la persona haya cambiado mientras tanto.
 */
export class PresentationController {
  private active = false;
  /** Lo que la persona quiere: encendido o apagado (aunque el apagado siga esperando a Rust). */
  private desired = false;
  private error: string | null = null;
  private pending = false;
  private revision = 0;
  private rustBudget = 0;
  private rustChain: Promise<void> = Promise.resolve();
  private readonly timeoutMs: number;

  constructor(
    private readonly deps: PresentationDeps,
    options: PresentationControllerOptions = {},
  ) {
    this.timeoutMs = options.rustTimeoutMs ?? RUST_TIMEOUT_MS;
  }

  snapshot(): PresentationSnapshot {
    return { active: this.active, error: this.error, pending: this.pending };
  }

  /** Aplica la copia local antes de preguntar a Rust y reconcilia después. */
  start(): Promise<PresentationSnapshot> {
    const local = this.deps.readLocal();
    this.active = local;
    this.desired = local;
    this.deps.apply(local);
    this.publish();
    const startRevision = this.revision;
    return this.scheduleRust(async () => {
      const remote = await this.readRemote();
      if (this.revision !== startRevision) return;
      const next = reconcilePresentationStart(local, remote);
      if (next.writeLocal) this.deps.writeLocal(true);
      this.active = next.active;
      this.desired = next.active;
      this.error = next.error;
      this.deps.apply(next.active);
      this.publish();
      if (!next.syncRust) return;
      const stored = await this.writeRemote(true);
      if (this.revision !== startRevision) return;
      this.error = stored ? next.error : PRESENTATION_ERROR_ON;
      this.publish();
    }).then(() => this.snapshot());
  }

  toggle(): Promise<PresentationSnapshot> {
    // Manda el estado deseado: con un apagado pendiente, pulsar otra vez es «déjalo encendido».
    return this.desired ? this.turnOff() : this.turnOnNow();
  }

  /** Fija un estado concreto; encender cuando ya está encendido no cambia nada. */
  setActive(active: boolean): Promise<PresentationSnapshot> {
    if (active) {
      return this.desired && this.active ? Promise.resolve(this.snapshot()) : this.turnOnNow();
    }
    return this.turnOff();
  }

  /** Apagar explícito (indicador o ajustes); si ya está apagado, no hace nada. */
  turnOff(): Promise<PresentationSnapshot> {
    if (!this.active) return Promise.resolve(this.snapshot());
    this.revision += 1;
    const revision = this.revision;
    this.desired = false;
    this.error = null;
    this.publish();
    return this.scheduleRust(async () => {
      const stored = await this.writeRemote(false);
      if (this.revision !== revision) return;
      if (!stored) {
        // Rust pudo apagarse más tarde: se rearma con true para que no vuelvan avisos con datos.
        await this.writeRemote(true);
        if (this.revision !== revision) return;
        // Rust no confirmó que ya no muestra datos: no se destapa nada y se dice.
        this.desired = true;
        this.active = true;
        this.error = PRESENTATION_ERROR_OFF;
        this.deps.apply(true);
        this.publish();
        return;
      }
      this.deps.writeLocal(false);
      this.active = false;
      this.desired = false;
      this.error = null;
      this.deps.apply(false);
      this.publish();
    }).then(() => this.snapshot());
  }

  private turnOnNow(): Promise<PresentationSnapshot> {
    // Primero se tapa la interfaz y se guarda la copia local, sin esperar a Rust.
    this.revision += 1;
    const revision = this.revision;
    this.desired = true;
    this.deps.writeLocal(true);
    this.active = true;
    this.error = null;
    this.deps.apply(true);
    this.publish();
    return this.scheduleRust(async () => {
      const stored = await this.writeRemote(true);
      if (this.revision !== revision) return;
      this.error = stored ? null : PRESENTATION_ERROR_ON;
      this.publish();
    }).then(() => this.snapshot());
  }

  private async readRemote(): Promise<boolean | null> {
    try {
      const value = await timed(() => this.deps.readRemote(), this.timeoutMs);
      return typeof value === 'boolean' ? value : null;
    } catch {
      return null;
    }
  }

  private async writeRemote(active: boolean): Promise<boolean> {
    try {
      return (await timed(() => this.deps.writeRemote(active), this.timeoutMs)) === active;
    } catch {
      return false;
    }
  }

  private scheduleRust(run: () => Promise<void>): Promise<void> {
    this.rustBudget += 1;
    this.pending = true;
    this.publish();
    const operation = this.rustChain.then(run, run);
    this.rustChain = operation.then(
      () => this.settleRust(),
      () => this.settleRust(),
    );
    return operation;
  }

  private settleRust(): void {
    this.rustBudget = Math.max(0, this.rustBudget - 1);
    if (this.rustBudget === 0) {
      this.pending = false;
      this.publish();
    }
  }

  private publish(): void {
    this.deps.notify(this.snapshot());
  }
}
