/**
 * El menú del mensaje solo se abre desde la burbuja y lo que le pertenece
 * (marcados con `data-message-part`), no desde el hueco vacío de su fila.
 * La tecla de menú llega sin coordenadas y siempre abre.
 */
export function opensMessageMenu(event: MouseEvent): boolean {
  if (event.clientX === 0 && event.clientY === 0) return true;
  const target = event.target as Partial<Pick<Element, 'closest'>> | null;
  return Boolean(target?.closest?.('[data-message-part]'));
}
