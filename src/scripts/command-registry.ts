import type { IconName } from '../lib/icons';

/** Grupo visible de una entrada de la paleta. */
export type CommandGroup = 'section' | 'setting' | 'action';

/** Comando ya registrado en la paleta. */
export interface PaletteCommand {
  /** Identificador único; registrar otro con el mismo id lo reemplaza. */
  id: string;
  title: string;
  subtitle?: string;
  group: CommandGroup;
  icon?: IconName;
  keywords?: readonly string[];
  /** Si devuelve false, la paleta oculta la acción mientras tanto. */
  available?: () => boolean;
  /** Ejecuta la acción al elegirla. Nunca debe enviar mensajes ni borrar nada. */
  run: () => void | Promise<void>;
}

/**
 * Datos aceptados al registrar; `group` es opcional y por defecto es `action`.
 * Se admiten `label` y `description` como alias de `title` y `subtitle`.
 */
export interface PaletteCommandInput {
  id: string;
  title?: string;
  label?: string;
  subtitle?: string;
  description?: string;
  group?: CommandGroup;
  icon?: IconName;
  keywords?: readonly string[];
  available?: () => boolean;
  run: () => void | Promise<void>;
}

const commands = new Map<string, PaletteCommand>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

/**
 * Registra una acción de la paleta. Devuelve una función para quitarla; si se
 * sustituyó por otra con el mismo id, la función antigua no toca la nueva.
 */
export function registerCommand(input: PaletteCommandInput): () => void {
  const title = typeof input?.title === 'string' ? input.title.trim() : (input?.label ?? '').trim();
  if (
    !input ||
    typeof input.id !== 'string' ||
    input.id.trim() === '' ||
    title === '' ||
    typeof input.run !== 'function'
  ) {
    throw new TypeError('Comando de paleta inválido');
  }
  const command: PaletteCommand = {
    id: input.id.trim(),
    title,
    subtitle: input.subtitle ?? input.description,
    group: input.group ?? 'action',
    icon: input.icon,
    keywords: input.keywords,
    available: input.available,
    run: input.run,
  };
  commands.set(command.id, command);
  notify();
  return () => {
    if (commands.get(command.id) === command) {
      commands.delete(command.id);
      notify();
    }
  };
}

/** Quita una acción por id; devuelve true si existía. */
export function unregisterCommand(id: string): boolean {
  const removed = commands.delete(id);
  if (removed) notify();
  return removed;
}

/** Lista las acciones registradas en orden de alta. */
export function listCommands(): PaletteCommand[] {
  return [...commands.values()];
}

/** Devuelve una acción registrada por id. */
export function getCommand(id: string): PaletteCommand | undefined {
  return commands.get(id);
}

/** Avisa cuando cambia el registro; otras funciones pueden añadir o quitar acciones. */
export function subscribeCommands(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
