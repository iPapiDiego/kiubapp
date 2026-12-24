import { waForward } from '../lib/tauri/forward';
import { onAccountChange } from './account-reset';
import type { Chat, Message } from '../types/wa';
import { sendTurn } from './conversation-media-actions';
import { canForward, forwardDelay, maxTargets, runForward } from './forward-logic';
import { sortMessages } from './conversation-logic';

export interface ForwardRequest { messages: Message[]; skipped: number }
export interface Notice { text: string; error: boolean }

const NOTICE_MS = 5000;
let request = $state.raw<ForwardRequest | null>(null);
let notice = $state.raw<Notice | null>(null);
let progress = $state.raw<{ done: number; total: number } | null>(null);
let halt: 'cancel' | 'offline' | null = null;
let generation = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Aviso breve compartido por las acciones de mensaje; `sticky` no caduca solo. */
export function announce(text: string, error = false, sticky = false): void {
  clearTimeout(timer);
  notice = { text, error };
  if (!sticky) timer = setTimeout(() => { notice = null; }, NOTICE_MS);
}

const offline = (state: string | undefined): boolean => !!state && state !== 'connected';
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, forwardDelay()));

async function send(messages: readonly Message[], targets: readonly Chat[]): Promise<void> {
  if (offline(typeof document === 'undefined' ? undefined : document.documentElement?.dataset.waState)) {
    announce('Sin conexión: no se ha reenviado nada.', true);
    return;
  }
  const current = generation;
  const batch = crypto.randomUUID();
  const items = messages.flatMap((message) => targets.map((chat) => ({ message, chat })));
  const total = items.length;
  const failed = new Set<string>();
  // Al bloquear o cambiar de cuenta, al cancelar y sin conexión no sale nada más.
  const stopped = (): boolean => current !== generation || halt !== null;
  halt = null;
  dismissNotice();
  progress = { done: 0, total };
  const done = await runForward(items, {
    stopped, pause,
    progress: (count) => { if (current === generation) progress = { done: count, total }; },
    send: ({ message, chat }) => sendTurn(chat.jid, async () => {
      if (stopped()) return false;
      try {
        const { results } = await waForward({
          chat_jid: message.chat_jid, message_id: message.id, batch_id: batch, total,
          targets: [{ chat_jid: chat.jid, client_id: crypto.randomUUID() }],
        });
        if (results.some((result) => !result.ok)) failed.add(chat.jid);
      } catch {
        failed.add(chat.jid);
      }
      return true;
    }),
  });
  if (current !== generation) return;
  progress = null;
  const names = targets.filter((chat) => failed.has(chat.jid)).map((chat) => chat.name).join(', ');
  const review = names ? ` Revisa: ${names}.` : '';
  if (halt === 'offline') {
    announce(`Sin conexión: se intentaron ${done} de ${total}. El resto no se enviará solo.${review}`, true, true);
  } else if (halt === 'cancel' && done < total) {
    announce(`Reenvío cancelado: se intentaron ${done} de ${total}.${review}`, Boolean(names), Boolean(names));
  } else if (names) {
    announce(`No se pudo reenviar todo a: ${names}. Revisa esos chats.`, true, true);
  } else {
    announce(targets.length === 1 ? `Reenviado a ${targets[0]?.name}` : `Reenviado a ${targets.length} chats`);
  }
}

function dismissNotice(): void {
  clearTimeout(timer);
  notice = null;
}

export const forwarding = {
  get request() { return request; },
  get notice() { return notice; },
  /** Envíos hechos y confirmados mientras hay un reenvío en curso. */
  get progress() { return progress; },
  /** Corta los que faltan; lo enviado no se toca. */
  cancel(): void { if (progress) halt = 'cancel'; },
  /** Abre el selector; nada sale hasta confirmar en él. */
  open(messages: readonly Message[]): void {
    if (progress) { announce('Hay un reenvío en curso: espera o cancélalo.', true); return; }
    const usable = sortMessages(messages.filter(canForward));
    if (usable.length === 0) { announce('Estos mensajes no se pueden reenviar.', true); return; }
    request = { messages: usable, skipped: messages.length - usable.length };
  },
  close(): void { request = null; },
  confirm(targets: readonly Chat[]): void {
    const pending = request;
    request = null;
    const sends = (pending?.messages.length ?? 0) * targets.length;
    if (!pending || progress || sends === 0 || targets.length > maxTargets(pending.messages)) return;
    void send(pending.messages, targets);
  },
  dismiss(): void { dismissNotice(); },
  reset(): void {
    generation += 1;
    request = null;
    progress = null;
    this.dismiss();
  },
};

/** Reintento de un reenvío fallido: el sidecar lo reconoce por el `client_id`. */
export async function retryForward(message: Message, clientId: string): Promise<void> {
  try {
    const { results } = await sendTurn(message.chat_jid, () => waForward({
      chat_jid: message.chat_jid, message_id: message.id, batch_id: crypto.randomUUID(), total: 1,
      targets: [{ chat_jid: message.chat_jid, client_id: clientId }],
    }));
    if (results.some((result) => !result.ok)) announce('No se pudo enviar. Inténtalo de nuevo.', true);
  } catch {
    announce('No se pudo enviar. Inténtalo de nuevo.', true);
  }
}

// Bloquear o cambiar de cuenta corta lo pendiente; cambiar de chat, no.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('shell-lock-changed', (event) => {
    if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) forwarding.reset();
  });
  onAccountChange((change) => { if (change.type === 'reset') forwarding.reset(); });
  // Perder la conexión corta lo pendiente aunque vuelva enseguida.
  window.addEventListener('wa-state-change', (event) => {
    if (progress && offline((event as CustomEvent<{ state?: string }>).detail?.state)) halt = 'offline';
  });
}
