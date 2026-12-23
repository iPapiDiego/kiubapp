export interface ChatSelectionSnapshot {
  activeJid: string | null;
  focusedJid: string | null;
}

export interface ChatSelectionInput extends ChatSelectionSnapshot {
  /** Chats existentes (activos y archivados), visibles o no con el filtro o búsqueda actual. */
  existingJids: readonly string[];
  /** Chats visibles con el filtro y la búsqueda actuales. */
  visibleJids: readonly string[];
  /** Solo el modo demo conserva la selección automática del primer chat. */
  allowAutoSelect: boolean;
}

/**
 * Decide el chat abierto y la fila enfocada cuando cambia la lista.
 * El chat abierto se conserva mientras exista en el store (aunque filtro o
 * búsqueda lo oculten) y solo se cierra si desaparece de él; en modo real
 * nunca se abre otro chat sin acción del usuario. El foco se limita a lo
 * visible. En demo se mantiene la selección inicial del primer chat visible.
 */
export function reconcileChatSelection(input: ChatSelectionInput): ChatSelectionSnapshot {
  const existing = new Set(input.existingJids);
  const visible = new Set(input.visibleJids);
  const keptActive =
    input.activeJid !== null && existing.has(input.activeJid) ? input.activeJid : null;
  const keptFocused =
    input.focusedJid !== null && visible.has(input.focusedJid) ? input.focusedJid : null;
  if (!input.allowAutoSelect) {
    return { activeJid: keptActive, focusedJid: keptFocused };
  }
  const activeJid = keptActive ?? input.visibleJids[0] ?? null;
  const focusedJid =
    keptFocused ?? (activeJid !== null && visible.has(activeJid) ? activeJid : null);
  return { activeJid, focusedJid };
}

/**
 * Elige el chat abierto dentro de Archivados: conserva el actual si sigue
 * archivado y, si no, abre el primero de la lista (o null si está vacía).
 */
export function resolveArchivedSelection(
  activeJid: string | null,
  archivedJids: readonly string[],
): string | null {
  if (activeJid !== null && archivedJids.includes(activeJid)) return activeJid;
  return archivedJids[0] ?? null;
}
