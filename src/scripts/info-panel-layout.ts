/**
 * El panel de información mide 320 px: en un panel de conversación más estrecho
 * que 700 px (320 px de información + ~380 px de conversación) flota encima en
 * vez de dejar la conversación en unos 45 px. El umbral se mide sobre el ancho
 * del PANEL (`[data-panel]`), no sobre el de la ventana, y coincide con el
 * `@container (max-width: 699.98px)` de `ChatInfoPanel.svelte`.
 */
export const INFO_PANEL_FLOAT_MAX_WIDTH = 699.98;

/** `true` si a ese ancho de panel la información debe flotar sobre su conversación. */
export function infoPanelFloatsAtWidth(panelWidth: number): boolean {
  return Number.isFinite(panelWidth) && panelWidth <= INFO_PANEL_FLOAT_MAX_WIDTH;
}

/** Ancho del panel de conversación (`[data-panel]`) que contiene al nodo. */
export function conversationPanelWidth(node: Element | null | undefined): number {
  const panel = node?.closest?.('[data-panel]') ?? null;
  if (!panel) return 0;
  if (typeof panel.getBoundingClientRect === 'function') {
    const width = panel.getBoundingClientRect().width;
    if (width > 0) return width;
  }
  return panel.clientWidth || 0;
}

/** Criterio único para CSS y JS: ¿la información flota en el panel de este nodo? */
export function infoPanelFloatsFor(node: Element | null | undefined): boolean {
  const width = conversationPanelWidth(node);
  if (width > 0) return infoPanelFloatsAtWidth(width);
  // Sin medición (DOM de prueba o panel oculto): ventana estrecha, como antes.
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia(`(max-width: ${INFO_PANEL_FLOAT_MAX_WIDTH}px)`).matches;
}
