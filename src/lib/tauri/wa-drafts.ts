import { invoke } from '@tauri-apps/api/core';
import type { MentionEntry } from '../../scripts/mentions-compose';

/** Estado privado de composición de un solo chat. */
export interface PersistedDraft { chat_jid: string; text: string; mentions: MentionEntry[] }
export const draftGeneration = (): Promise<[number, number]> => invoke('wa_draft_generation');
export const draftGet = (generation: number, jid: string): Promise<PersistedDraft | null> => invoke('wa_draft_get', { generation, jid });
export const draftUpdate = (generation: number, revision: number, draft: PersistedDraft, immediate: boolean): Promise<void> => invoke('wa_draft_update', { generation, revision, draft, immediate });
