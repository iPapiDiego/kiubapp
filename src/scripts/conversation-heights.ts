/**
 * Alturas ya medidas de cada chat, para que al volver las filas nazcan en su sitio. Solo números
 * en memoria; valen para el mismo ancho y tamaño de texto y se borran al bloquear o salir.
 */
const LIMIT = 8;
const chats = new Map<string, { width: number; scale: number; heights: Map<string, number> }>();
let viewport = { width: 720, height: 600 };

export const lastViewport = (): { width: number; height: number } => viewport;
export function rememberViewport(width: number, height: number): void {
  if (width > 0 && height > 0) viewport = { width, height };
}
export function savedHeights(jid: string, width: number, scale: number): Iterable<[string, number]> {
  const saved = chats.get(jid);
  return saved && saved.width === width && saved.scale === scale ? saved.heights : [];
}
export function saveHeights(jid: string, width: number, scale: number, heights: Iterable<[string, number]>): void {
  chats.delete(jid);
  chats.set(jid, { width, scale, heights: new Map(heights) });
  if (chats.size > LIMIT) chats.delete(chats.keys().next().value!);
}
export function clearHeights(): void { chats.clear(); }
