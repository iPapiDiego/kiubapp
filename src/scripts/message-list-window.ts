import { estimateRowHeight, type ConversationRow } from './conversation-rows';
import { measureKey } from './group-authors';

/** Offsets acumulados de las filas y alto total de la lista virtual. */
export interface RowLayout {
  out: number[];
  total: number;
}

/** Ventana de filas visibles y desplazamiento del bloque pintado. */
export interface RowWindow {
  start: number;
  end: number;
  baseY: number;
}

export interface VirtualWindowInput {
  count: number;
  offsets: readonly number[];
  total: number;
  positioned: boolean;
  scrollTop: number;
  viewportHeight: number;
  overscan: number;
}

export function rowKeys(rows: readonly ConversationRow[]): string[] {
  return rows.map((row) => row.key);
}

/** Altura de cada fila: la medida en el DOM si existe; si no, la estimada. */
export function measureRowHeights(
  rows: readonly ConversationRow[],
  measured: ReadonlyMap<string, number>,
  width: number,
  scale: number,
): number[] {
  return rows.map((row) => {
    const known = measured.get(measureKey(row));
    return known !== undefined ? known : estimateRowHeight(row, width, scale);
  });
}

/** Índice de la fila que ocupa `y`, por búsqueda binaria en los offsets. */
export function findRowAtOffset(offsets: readonly number[], y: number): number {
  let low = 0;
  let high = offsets.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if ((offsets[mid] ?? 0) <= y) low = mid + 1;
    else high = mid;
  }
  return Math.min(offsets.length - 1, Math.max(0, low - 1));
}

export function layoutRows(heights: readonly number[]): RowLayout {
  const out: number[] = [];
  let total = 0;
  for (const height of heights) {
    out.push(total);
    total += height;
  }
  return { out, total };
}

/**
 * Filas que toca pintar. Antes de colocarse el desplazamiento se muestran las
 * del final, que es donde se abre el chat.
 */
export function virtualWindow(input: VirtualWindowInput): RowWindow {
  const { count, offsets, total, positioned, scrollTop, viewportHeight, overscan } = input;
  if (count === 0) return { start: 0, end: 0, baseY: 0 };
  const top = positioned ? scrollTop : Math.max(0, total - viewportHeight);
  const start = Math.max(0, findRowAtOffset(offsets, top) - overscan);
  const end = Math.min(count, findRowAtOffset(offsets, top + viewportHeight) + 1 + overscan);
  return { start, end: Math.max(start, end), baseY: offsets[start] ?? 0 };
}
