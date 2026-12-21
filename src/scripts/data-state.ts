/** Estados de vinculación/cierre: son los únicos que ocultan la interfaz y vacían datos. */
const LINK_STATES: ReadonlySet<string> = new Set(['unpaired', 'pairing', 'logged_out']);

/** Indica si el estado corresponde a la pantalla de vinculación o a una sesión cerrada. */
export function isLinkState(state: string | null | undefined): boolean {
  return typeof state === 'string' && LINK_STATES.has(state);
}

/**
 * Indica si la interfaz local y sus datos pueden mostrarse en el estado dado.
 * `starting`, `connecting`, `disconnected` y `connected` muestran los datos locales;
 * `unpaired`, `pairing` y `logged_out` muestran la vinculación y los vacían.
 */
export function canShowData(state: string | null | undefined): boolean {
  return !isLinkState(state);
}

/** Aviso discreto «Conectando…» mientras hay datos visibles pero aún no hay conexión. */
export function showsConnectingNotice(state: string | null | undefined): boolean {
  return canShowData(state) && state !== 'connected';
}

/** El shell está listo para cargar datos si está desbloqueado y el estado permite mostrarlos. */
export function shellReady(
  locked: string | null | undefined,
  state: string | null | undefined,
): boolean {
  return locked === 'false' && canShowData(state);
}
