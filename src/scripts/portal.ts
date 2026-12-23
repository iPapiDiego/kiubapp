/**
 * Saca un emergente `fixed` del panel donde nace y lo cuelga de `#app-shell`,
 * que ocupa toda la ventana. Así ningún `backdrop-filter` intermedio lo atrapa,
 * conserva los selectores del tema y queda `inert` bajo la pantalla de bloqueo.
 */
export function portalToShell(node: HTMLElement): { destroy: () => void } {
  (document.getElementById('app-shell') ?? document.body).appendChild(node);
  return { destroy: () => node.remove() };
}
