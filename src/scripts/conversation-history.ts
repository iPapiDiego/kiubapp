import type { Message } from '../types/wa';
import { upsertMessage } from './conversation-logic';

/** No concatena eventos nuevos a un tramo histórico que puede tener un hueco. */
export function receiveInWindow(messages: Message[], incoming: Message, historical: boolean): Message[] {
  return historical ? messages : upsertMessage(messages, incoming);
}
