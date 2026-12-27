import type { Message, MessagesListResult, MessagesOlderResult, OlderStatus } from '../types/wa';
import type { ConversationPagesHost, PagesOwnerResolver } from './conversation-controller-pages';
import { isTauriRuntime } from '../lib/platform';
import { waMessagesList, waMessagesOlder } from '../lib/tauri/wa';
import { retryUntil } from './retry';

export type OlderPhase = 'idle' | 'requesting' | 'done' | 'timeout' | 'offline' | 'no_anchor';

export const OLDER_TEXT: Record<Exclude<OlderPhase, 'idle'>, string> = {
  requesting: 'Pidiendo mensajes anteriores al teléfono…',
  done: 'No hay más mensajes en el teléfono',
  timeout: 'El teléfono no respondió',
  offline: 'Sin conexión',
  no_anchor: 'Vuelve a vincular para traer sus mensajes',
};

export interface OlderOutcome {
  phase: OlderPhase;
  messages: Message[];
  nextBefore: string | null;
}

export function phaseFromStatus(status: OlderStatus): OlderPhase {
  switch (status) {
    case 'ok': return 'idle';
    case 'empty': return 'done';
    case 'offline': return 'offline';
    case 'no_anchor': return 'no_anchor';
    case 'timeout':
    case 'busy':
    default: return 'timeout';
  }
}

export function outcomeFromResult(result: MessagesOlderResult): OlderOutcome {
  const phase = phaseFromStatus(result.status);
  if (phase !== 'idle') return { phase, messages: [], nextBefore: null };
  return {
    phase: 'idle',
    messages: Array.isArray(result.messages) ? result.messages : [],
    nextBefore: result.next_before ?? null,
  };
}

export interface DemoOlderInput {
  phase?: OlderPhase | null;
  delayMs?: number;
}

function demoResult(input: DemoOlderInput): MessagesOlderResult {
  switch (input.phase) {
    case 'done': return { status: 'empty', messages: [], next_before: null };
    case 'timeout': return { status: 'timeout', messages: [], next_before: null };
    case 'offline': return { status: 'offline', messages: [], next_before: null };
    case 'no_anchor': return { status: 'no_anchor', messages: [], next_before: null };
    case 'requesting': return { status: 'timeout', messages: [], next_before: null };
    default: return { status: 'empty', messages: [], next_before: null };
  }
}

/** Consulta al sidecar o simula un resultado demo sin tocar el teléfono. */
export async function requestOlderMessages(
  chatJid: string,
  demo: DemoOlderInput = {},
): Promise<OlderOutcome> {
  if (!isTauriRuntime()) {
    if (demo.delayMs) await new Promise((resolve) => setTimeout(resolve, demo.delayMs));
    return outcomeFromResult(demoResult(demo));
  }
  try {
    const result = await waMessagesOlder(chatJid);
    return outcomeFromResult(result);
  } catch {
    return { phase: 'offline', messages: [], nextBefore: null };
  }
}

export function mergeOlderMessages(older: readonly Message[], current: readonly Message[]): Message[] {
  const byId = new Map<string, Message>();
  for (const message of older) byId.set(message.id, message);
  for (const message of current) byId.set(message.id, message);
  return [...byId.values()].sort((a, b) => a.timestamp - b.timestamp || a.id.localeCompare(b.id));
}

export function shouldShowOlderNotice(phase: OlderPhase): boolean {
  return phase === 'requesting' || phase === 'done' || phase === 'timeout' ||
    phase === 'offline' || phase === 'no_anchor';
}

export function canRetryOlder(phase: OlderPhase): boolean {
  return phase === 'timeout' || phase === 'offline';
}

export function canAskPhoneOlder(phase: OlderPhase, hasLocalMore: boolean): boolean {
  return hasLocalMore || phase === 'idle';
}

export interface OlderHost {
  native: boolean;
  chatJid: string;
  nextBefore: string | null;
  isCancelled: () => boolean;
  getPhase: () => OlderPhase;
  setPhase: (phase: OlderPhase) => void;
  setLoadingLocal: (loading: boolean) => void;
  isOnline: () => boolean;
  demoPhase: OlderPhase | null;
  applyLocal: (result: MessagesListResult) => void;
  applyPhone: (outcome: OlderOutcome) => void;
}

/** Carga la página local anterior o, si se acabó, pide 50 más al teléfono/canal. */
export async function runLoadOlder(host: OlderHost): Promise<void> {
  const phase = host.getPhase();
  if (phase === 'requesting') return;
  if (host.nextBefore) {
    const before = host.nextBefore;
    host.setLoadingLocal(true);
    try {
      const result = await retryUntil(
        () => waMessagesList({ chat_jid: host.chatJid, limit: 50, before }),
        { isCancelled: host.isCancelled },
      );
      if (host.isCancelled()) return;
      host.applyLocal(result);
    } catch {
      // Cancelado por bloqueo, cambio de cuenta o de chat.
    } finally {
      if (!host.isCancelled()) host.setLoadingLocal(false);
    }
    return;
  }
  if (phase !== 'idle') return;
  if (host.native && !host.isOnline()) {
    host.setPhase('offline');
    return;
  }
  host.setPhase('requesting');
  const outcome = await requestOlderMessages(host.chatJid, {
    phase: host.native ? undefined : host.demoPhase ?? undefined,
    delayMs: host.native ? 0 : 120,
  });
  if (host.isCancelled()) return;
  host.applyPhone(outcome);
}

/** Carga mensajes anteriores sobre el controlador que tenga el chat (aunque cambie de panel). */
export function runLoadOlderInPanel(
  host: ConversationPagesHost,
  ownerForChat: PagesOwnerResolver,
  options: {
    isOnline: () => boolean;
    demoPhase: () => OlderPhase | null;
    mergeOlder?: (older: readonly Message[], current: readonly Message[]) => Message[];
  },
): () => Promise<void> {
  return async function loadOlder(): Promise<void> {
    if (!host.chat || host.loadingOlder) return;
    const active = host.chat;
    const current = host.revision;
    const target = (): ConversationPagesHost | null => {
      const owner = ownerForChat(active.jid) ?? host;
      return owner.chat?.jid === active.jid && owner.revision === current ? owner : null;
    };
    await runLoadOlder({
      native: host.native,
      chatJid: active.jid,
      nextBefore: host.nextBefore,
      isCancelled: () => {
        const owner = target();
        return !owner || owner.locked;
      },
      getPhase: () => target()?.olderPhase ?? 'idle',
      setPhase: (phase) => { const owner = target(); if (owner) owner.olderPhase = phase; },
      setLoadingLocal: (loading) => { const owner = target(); if (owner) owner.loadingOlder = loading; },
      isOnline: options.isOnline,
      demoPhase: options.demoPhase(),
      applyLocal: (result) => {
        const owner = target();
        if (!owner) return;
        const mergeOlder = options.mergeOlder ?? mergeOlderMessages;
        owner.messages = mergeOlder(result.messages, owner.messages);
        owner.nextBefore = result.next_before;
        owner.rememberActive();
      },
      applyPhone: (outcome) => {
        const owner = target();
        if (!owner) return;
        if (outcome.phase === 'idle') {
          if (outcome.messages.length === 0) {
            owner.olderPhase = 'done';
            return;
          }
          const mergeOlder = options.mergeOlder ?? mergeOlderMessages;
          owner.messages = mergeOlder(outcome.messages, owner.messages);
          owner.nextBefore = outcome.nextBefore;
          owner.rememberActive();
          owner.olderPhase = 'idle';
          return;
        }
        owner.olderPhase = outcome.phase;
      },
    });
  };
}
