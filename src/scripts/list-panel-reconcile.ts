import { reconcileOpenPanels as reconcileBusPanels } from './conversation-bus';

let partialJids = new Set<string>();

/**
 * Reconcilia los paneles con la lista de chats. Durante la primera carga por
 * páginas solo recuerda los jids vistos; al completar los usa una sola vez
 * para detectar bajas y los olvida. Después solo reconcilia con listas completas,
 * así que un contacto suelto abierto más tarde no se cierra por no estar en la lista.
 */
export function reconcileOpenPanels(jids: readonly string[], loaded: boolean): void {
  if (!loaded) {
    if (jids.length === 0) partialJids.clear();
    else for (const jid of jids) partialJids.add(jid);
    return;
  }
  if (partialJids.size > 0) {
    const seed = new Set(partialJids);
    partialJids = new Set();
    for (const jid of jids) seed.add(jid);
    reconcileBusPanels([...seed]);
  }
  reconcileBusPanels(jids);
}

/** Olvida lo recordado de páginas parciales (pruebas o remontaje limpio). */
export function resetListPanelReconcile(): void {
  partialJids = new Set();
}
