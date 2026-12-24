import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime } from '../lib/platform';
import { waPersonInfo } from '../lib/tauri/people';
import { waChatInfo } from '../lib/tauri/wa';
import type { PersonInfo } from '../types/people';
import type { ChatInfo } from '../types/wa';
import { demoChatInfo, demoPersonInfo } from './demo-people';
import { createInfoCache } from './info-cache';
import { onMemoryRelease } from './memory-release';

/** Una sola petición de información por apertura, con caché corta en memoria. */
export const chatInfoCache = createInfoCache<ChatInfo>(
  (jid) => (isTauriRuntime() ? waChatInfo(jid) : demoChatInfo(jid)),
);
export const personCache = createInfoCache<PersonInfo>(
  async (jid) => (isTauriRuntime() ? waPersonInfo(jid) : demoPersonInfo(jid)),
);

onMemoryRelease(() => {
  chatInfoCache.release();
  personCache.release();
});

if (typeof window !== 'undefined' && isTauriRuntime()) {
  const drop = (jid: string | undefined): void => { if (jid) chatInfoCache.invalidate(jid); };
  void listen<{ jid?: string }>('wa://group-changed', ({ payload }) => drop(payload?.jid)).catch(() => {});
  void listen<{ chat_jid?: string }>('wa://chat-pinned', ({ payload }) => drop(payload?.chat_jid)).catch(() => {});
}
