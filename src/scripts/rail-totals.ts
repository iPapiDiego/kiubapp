/**
 * Totales de la barra lateral. Las islas pueden publicar antes de que
 * `shell.ts` escuche (y algunas no vuelven a publicar), así que se guarda el
 * último valor y se entrega al suscribirse, además del evento.
 */
export type RailTotal =
  | 'chats-unread-total'
  | 'chats-archived-total'
  | 'channels-unread-total'
  | 'communities-unread-total';

const last = new Map<RailTotal, number>();

export function publishRailTotal(name: RailTotal, total: number): void {
  last.set(name, total);
  window.dispatchEvent(new CustomEvent(name, { detail: total }));
}

export function followRailTotal(name: RailTotal, listener: (event: Event) => void): void {
  window.addEventListener(name, listener);
  const total = last.get(name);
  if (total !== undefined) listener(new CustomEvent(name, { detail: total }));
}
