import { invoke } from '@tauri-apps/api/core';
import type { MentionPerson, MessagesBySenderParams, PersonInfo } from '../../types/people';
import type { MessagesSearchResult } from '../../types/wa';

/** Ficha de una persona (teléfono o LID). */
export const waPersonInfo = (jid: string, localOnly?: boolean): Promise<PersonInfo> => invoke('wa_person_info', { jid, localOnly });
/** Mensajes locales de una persona en un chat; `before` es el `next_cursor` anterior. */
export const waMessagesBySender = (params: MessagesBySenderParams): Promise<MessagesSearchResult> =>
  invoke('wa_messages_by_sender', { params });
/** Nombres para los `@número` de los mensajes (hasta 50 a la vez). */
export const waResolveMentions = (ids: string[]): Promise<{ people: MentionPerson[] }> =>
  invoke('wa_resolve_mentions', { ids });
