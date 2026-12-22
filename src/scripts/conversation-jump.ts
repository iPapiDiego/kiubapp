export interface JumpRowLike {
  key: string;
  kind: string;
  message?: { id: string };
  group?: readonly { id: string }[];
}

/** El resaltado del salto dura 1,5 s. */
export const JUMP_HIGHLIGHT_MS = 1500;
/** Aviso breve cuando el original no está cargado. */
export const JUMP_NOTICE_MS = 2600;

/** Índice de la fila que contiene el mensaje, incluidos los grupos de fotos. */
export function findMessageRow(rows: readonly JumpRowLike[], id: string): number {
  return rows.findIndex((row) => rowContainsMessage(row, id));
}

/** Indica si una fila de mensaje contiene el id, sea la primaria o parte del grupo. */
export function rowContainsMessage(row: JumpRowLike | undefined, id: string): boolean {
  if (!row || row.kind !== 'message') return false;
  if (row.message?.id === id) return true;
  return Boolean(row.group?.some((item) => item.id === id));
}

/** scrollTop que centra la fila en el viewport sin salirse del rango válido. */
export function centeredScrollTop(
  offset: number,
  height: number,
  viewport: number,
  maxScrollTop: number,
): number {
  const max = Math.max(0, maxScrollTop);
  const desired = offset + height / 2 - Math.max(0, viewport) / 2;
  return Math.min(Math.max(0, desired), max);
}
