import type { Message } from '../types/wa';
import { estimateMessageHeight, groupMessagesByDay } from './conversation-logic';
import { groupPhotoRuns } from './conversation-media';

export type ConversationRow =
  | { key: string; kind: 'day'; label: string }
  | { key: string; kind: 'message'; message: Message; group?: Message[] }
  | { key: string; kind: 'typing' };

export const DAY_ROW_HEIGHT = 28;
export const TYPING_ROW_HEIGHT = 30;

/** Construye las filas de la lista virtual: días, grupos de fotos y «escribiendo…». */
export function buildConversationRows(
  messages: readonly Message[],
  nowSeconds: number,
  typing = false,
): ConversationRow[] {
  const out: ConversationRow[] = [];
  for (const group of groupMessagesByDay(messages, nowSeconds)) {
    out.push({ key: `day:${group.key}`, kind: 'day', label: group.label });
    for (const run of groupPhotoRuns(group.messages)) {
      const primary = run[run.length - 1];
      if (!primary) continue;
      out.push({
        key: run.length > 1 ? `photos:${run[0]?.id}:${primary.id}` : primary.id,
        kind: 'message',
        message: primary,
        group: run.length > 1 ? run : undefined,
      });
    }
  }
  if (typing) out.push({ key: 'typing', kind: 'typing' });
  return out;
}

/** Altura estimada de una fila antes de medirla en el DOM. */
export function estimateRowHeight(
  row: ConversationRow,
  width: number,
  scale = 1,
): number {
  if (row.kind === 'day') return DAY_ROW_HEIGHT;
  if (row.kind === 'typing') return TYPING_ROW_HEIGHT;
  return estimateMessageHeight(row.message, {
    group: row.group,
    width,
    inlineMeta: true,
    scale,
  });
}
