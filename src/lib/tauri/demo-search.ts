import { demoConversation } from '../../scripts/conversation-demo';
import { demoChatsFor } from '../../scripts/demo-chats';
import type { Message, MessagesAroundParams, MessagesListResult, MessagesSearchParams, MessagesSearchResult } from '../../types/wa';

function messagesFor(jid: string): Message[] {
  const chat = [...demoChatsFor(false), ...demoChatsFor(true)].find((item) => item.jid === jid);
  if (!chat) throw new Error('Chat no disponible');
  return demoConversation(chat).messages;
}

function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Respuestas de demostración con los mismos límites que el backend. */
export function demoMessagesSearch(params: MessagesSearchParams): MessagesSearchResult {
  const query = params.text.trim();
  if ([...query].length < 2 || [...query].length > 100 || !Number.isInteger(params.limit) || params.limit < 1 || params.limit > 100) throw new Error('Parámetros inválidos');
  const matches = messagesFor(params.chat_jid).filter((m) => m.kind !== 'deleted' && [m.text, m.caption].some((v) => v != null && fold(v).includes(fold(query))))
    .sort((a, b) => b.timestamp - a.timestamp || b.id.localeCompare(a.id));
  const start = params.before == null ? 0 : matches.findIndex((m) => m.id === params.before) + 1;
  if (params.before != null && start === 0) throw new Error('Cursor inválido');
  const page = matches.slice(start, start + params.limit);
  return {
    results: page.map((m) => ({ id: m.id, sender_jid: m.sender_jid, sender_name: m.sender_name, timestamp: m.timestamp, from_me: m.from_me, kind: m.kind, snippet: [...([m.text, m.caption].find((value) => value != null && fold(value).includes(fold(query))) ?? '').trim()].slice(0, 120).join('') })),
    next_cursor: start + page.length < matches.length ? page.at(-1)?.id ?? null : null,
  };
}

export function demoMessagesAround(params: MessagesAroundParams): MessagesListResult {
  if (!Number.isInteger(params.limit) || params.limit < 1 || params.limit > 100) throw new Error('Parámetros inválidos');
  const messages = messagesFor(params.chat_jid).sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));
  const index = messages.findIndex((m) => m.id === params.message_id);
  if (index < 0) throw new Error('Mensaje no disponible');
  const start = Math.max(0, index - Math.floor(params.limit / 2));
  return { messages: messages.slice(start, start + params.limit), next_before: start > 0 ? messages[start]?.id ?? null : null, pinned: null };
}
