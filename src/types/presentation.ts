/** Estado del modo presentación que comparten el controlador, los ajustes y el indicador. */
export interface PresentationSnapshot {
  /** La interfaz está tapada y los avisos del sistema salen sin datos. */
  active: boolean;
  /** Mensaje visible cuando Rust no pudo confirmar el cambio. */
  error: string | null;
  /** Hay una llamada a Rust en curso. */
  pending: boolean;
}
