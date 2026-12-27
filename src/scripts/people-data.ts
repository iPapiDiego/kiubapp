import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime } from '../lib/platform';
import { waPersonInfo } from '../lib/tauri/people';
import { waChatInfo } from '../lib/tauri/wa';
import type { PersonInfo } from '../types/people';
import type { ChatInfo } from '../types/wa';
import { demoChatInfo, demoPersonInfo } from './demo-people';
import { createInfoCache } from './info-cache';
import { onMemoryRelease } from './memory-release';

async function chatFull(jid: string): Promise<ChatInfo> {
  return isTauriRuntime() ? waChatInfo(jid) : demoChatInfo(jid);
}
async function chatLocal(jid: string): Promise<ChatInfo> {
  return isTauriRuntime() ? waChatInfo(jid, true) : demoChatInfo(jid);
}
async function personFull(jid: string): Promise<PersonInfo> {
  return isTauriRuntime() ? waPersonInfo(jid) : demoPersonInfo(jid);
}
async function personLocal(jid: string): Promise<PersonInfo> {
  return isTauriRuntime() ? waPersonInfo(jid, true) : demoPersonInfo(jid);
}

/** Último valor por chat/persona (LRU acotada) y petición completa con TTL corto. */
export const chatInfoCache = createInfoCache<ChatInfo>(chatFull, { limit: 64 });
export const personCache = createInfoCache<PersonInfo>(personFull, { limit: 64 });

/** Último valor conocido para pintarlo al reabrir antes de refrescar. */
export function peekChatInfo(jid: string): ChatInfo | null {
  return chatInfoCache.peek(jid) ?? null;
}
export function peekPersonInfo(jid: string): PersonInfo | null {
  return personCache.peek(jid) ?? null;
}

export interface InfoHandlers<T> {
  /** `definitive` es false mientras falten datos de red (partial). */
  update(value: T, stage: 'cached' | 'local' | 'full', definitive: boolean): void;
  /** `local`: ni siquiera había datos locales; `full`: se conserva lo local/parcial. */
  fail(stage: 'local' | 'full'): void;
}

export interface InfoRequestOptions {
  /** false en reintentos de la misma apertura: solo repite la petición completa. */
  local?: boolean;
}

export interface InfoLoaderDeps<T> {
  local: (key: string) => Promise<T>;
  full: (key: string) => Promise<T>;
}

function requestLocalFirst<T extends { partial?: true }>(
  key: string,
  cache: ReturnType<typeof createInfoCache<T>>,
  handlers: InfoHandlers<T>,
  options: InfoRequestOptions,
  load: InfoLoaderDeps<T>,
): () => void {
  let cancelled = false;
  // Soltar la caché (bloqueo, sesión o ahorro) invalida esta petición en vuelo.
  const generation = cache.generation;
  const stale = (): boolean => cancelled || cache.generation !== generation;
  const cached = cache.peek(key);
  let complete = cached !== undefined && cached.partial !== true;
  if (cached !== undefined) {
    handlers.update(cached, 'cached', complete);
  }

  async function run(): Promise<void> {
    let localFailed = false;
    if (options.local !== false) {
      let localInfo: T | null = null;
      try {
        localInfo = await load.local(key);
      } catch {
        // La completa se pide igual; el error solo se muestra si también falla.
        localFailed = true;
      }
      if (stale()) return;
      if (localInfo !== null) {
        const partialLocal: T = localInfo.partial === true ? localInfo : { ...localInfo, partial: true as const };
        // Una respuesta local tardía nunca pisa a la completa que ya se mostraba.
        if (!complete) {
          cache.set(key, partialLocal);
          handlers.update(partialLocal, 'local', false);
        }
      }
    }
    let fullInfo: T;
    try {
      fullInfo = await load.full(key);
    } catch {
      if (!stale()) handlers.fail(localFailed ? 'local' : 'full');
      return;
    }
    if (stale()) return;
    const definitive = fullInfo.partial !== true;
    if (!definitive && complete) {
      // Lo completo ya visible se conserva; solo se avisa de que no se pudo refrescar.
      handlers.fail('full');
      return;
    }
    complete = definitive;
    cache.set(key, fullInfo);
    handlers.update(fullInfo, 'full', definitive);
    if (!definitive) handlers.fail('full');
  }
  void run();
  return () => { cancelled = true; };
}

/** Una petición local y una completa por apertura; pinta al instante lo local y lo último. */
export function requestChatInfo(
  jid: string,
  handlers: InfoHandlers<ChatInfo>,
  options: InfoRequestOptions = {},
  deps: Partial<InfoLoaderDeps<ChatInfo>> = {},
): () => void {
  return requestLocalFirst(jid, chatInfoCache, handlers, options, {
    local: deps.local ?? chatLocal,
    full: deps.full ?? chatFull,
  });
}

/** Igual para la ficha de una persona. */
export function requestPersonInfo(
  jid: string,
  handlers: InfoHandlers<PersonInfo>,
  options: InfoRequestOptions = {},
  deps: Partial<InfoLoaderDeps<PersonInfo>> = {},
): () => void {
  return requestLocalFirst(jid, personCache, handlers, options, {
    local: deps.local ?? personLocal,
    full: deps.full ?? personFull,
  });
}

onMemoryRelease(() => {
  chatInfoCache.release();
  personCache.release();
});

if (typeof window !== 'undefined' && isTauriRuntime()) {
  const drop = (jid: string | undefined): void => { if (jid) chatInfoCache.invalidate(jid); };
  void listen<{ jid?: string }>('wa://group-changed', ({ payload }) => drop(payload?.jid)).catch(() => {});
  void listen<{ chat_jid?: string }>('wa://chat-pinned', ({ payload }) => drop(payload?.chat_jid)).catch(() => {});
}
