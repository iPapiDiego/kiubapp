export interface ChatSelectionSnapshot {
  activeJid: string | null;
  focusedJid: string | null;
}

export interface ChatSelectionInput extends ChatSelectionSnapshot {
  visibleJids: readonly string[];
  /** Solo el modo demo conserva la selección automática del primer chat. */
  allowAutoSelect: boolean;
}

/**
 * Decide el chat abierto y la fila enfocada cuando cambia la lista visible.
 * En modo real lo ausente se limpia sin abrir ni enfocar otro chat; en demo
 * se mantiene la selección inicial del primer chat visible.
 */
export function reconcileChatSelection(input: ChatSelectionInput): ChatSelectionSnapshot {
  const visible = new Set(input.visibleJids);
  const keptActive =
    input.activeJid !== null && visible.has(input.activeJid) ? input.activeJid : null;
  const keptFocused =
    input.focusedJid !== null && visible.has(input.focusedJid) ? input.focusedJid : null;
  if (!input.allowAutoSelect) {
    return { activeJid: keptActive, focusedJid: keptFocused };
  }
  const activeJid = keptActive ?? input.visibleJids[0] ?? null;
  const focusedJid = keptFocused ?? activeJid;
  return { activeJid, focusedJid };
}
