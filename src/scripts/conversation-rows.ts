import type { Message, WaCall } from '../types/wa';
import { visibleChatCalls } from './chat-calls';
import { estimateMessageHeight, groupMessagesByDay } from './conversation-logic';
import { groupPhotoRuns } from './conversation-media';
import { AUTHOR_GAP, AUTHOR_INDENT, AUTHOR_LINE_HEIGHT, markAuthors, type AuthorPlace } from './group-authors';

export type ConversationRow =
  | { key: string; kind: 'day'; label: string }
  | { key: string; kind: 'message'; message: Message; group?: Message[]; author?: AuthorPlace }
  | { key: string; kind: 'typing' }
  | { key: string; kind: 'call'; call: WaCall };

export const DAY_ROW_HEIGHT = 28;
export const TYPING_ROW_HEIGHT = 30;
export const CALL_ROW_HEIGHT = 32;
export const SYSTEM_ROW_HEIGHT = 28;

function pushMessages(out: ConversationRow[], messages: readonly Message[]): void {
  for (const run of groupPhotoRuns(messages)) {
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

/**
 * Construye las filas de la lista virtual: días, grupos de fotos, llamadas en su
 * fecha y «escribiendo…».
 */
export function buildConversationRows(
  messages: readonly Message[],
  nowSeconds: number,
  typing = false,
  calls: readonly WaCall[] = visibleChatCalls(),
): ConversationRow[] {
  const out: ConversationRow[] = [];
  // Las llamadas solo toman prestada la fecha para caer en su día.
  const marks = new Map<Message, WaCall>(
    calls.map((call) => [{ id: `call:${call.id}`, timestamp: call.timestamp } as Message, call]),
  );
  const items = marks.size > 0 ? [...messages, ...marks.keys()] : messages;
  for (const group of groupMessagesByDay(items, nowSeconds)) {
    out.push({ key: `day:${group.key}`, kind: 'day', label: group.label });
    let pending: Message[] = [];
    for (const item of group.messages) {
      const call = marks.get(item);
      if (!call) {
        pending.push(item);
        continue;
      }
      pushMessages(out, pending);
      pending = [];
      out.push({ key: item.id, kind: 'call', call });
    }
    pushMessages(out, pending);
  }
  if (typing) out.push({ key: 'typing', kind: 'typing' });
  return markAuthors(out);
}

/** Altura estimada de una fila antes de medirla en el DOM. */
export function estimateRowHeight(
  row: ConversationRow,
  width: number,
  scale = 1,
): number {
  if (row.kind === 'day') return DAY_ROW_HEIGHT;
  if (row.kind === 'typing') return TYPING_ROW_HEIGHT;
  if (row.kind === 'call') return CALL_ROW_HEIGHT;
  if (row.message.kind === 'system') return SYSTEM_ROW_HEIGHT;
  const name = row.author === 'first' ? AUTHOR_LINE_HEIGHT * scale + AUTHOR_GAP : 0;
  return name + estimateMessageHeight(row.message, {
    group: row.group,
    width: row.author ? width - AUTHOR_INDENT : width,
    inlineMeta: true,
    scale,
  });
}
