import { waSendText } from '../lib/tauri/wa';
import type { Message, SendTextParams } from '../types/wa';
import { sortMessages } from './conversation-logic';

/** Reconstruye únicamente UUID válidos del identificador del sidecar. */
export function clientIdFromMessageId(id: string): string | null {
  if (!/^[0-9A-F]{12}[1-8][0-9A-F]{3}[89AB][0-9A-F]{15}$/.test(id)) return null;
  return `${id.slice(0, 8)}-${id.slice(8, 12)}-${id.slice(12, 16)}-${id.slice(16, 20)}-${id.slice(20)}`.toLowerCase();
}

/** Retiene exclusivamente mensajes pendientes o fallidos en memoria. */
export class ConversationOutbox {
  private items = new Map<string, Map<string, Message>>();
  private flights = new Map<string, { retry: boolean }>();
  /** Menciones por mensaje mientras sigue pendiente o fallido, para reintentar. */
  private mentions = new Map<string, string[]>();
  private linkTokens = new Map<string, string>();
  private generation = 0;
  constructor(private sendText: typeof waSendText = waSendText) {}

  snapshot(): number { return this.generation; }
  isCurrent(snapshot: number): boolean { return snapshot === this.generation; }
  clear(): void { this.generation++; this.items.clear(); this.flights.clear(); this.mentions.clear(); this.linkTokens.clear(); }
  private key(jid: string, id: string): string { return `${jid}\0${id}`; }
  isRetrying(jid: string, id: string): boolean { return this.flights.get(this.key(jid, id))?.retry === true; }
  setLinkPreviewToken(jid: string, id: string, token: string): void { this.linkTokens.set(this.key(jid, id), token); }
  setMentions(jid: string, id: string, mentions: readonly string[]): void {
    const key = this.key(jid, id);
    if (mentions.length > 0) this.mentions.set(key, [...mentions]);
    else this.mentions.delete(key);
  }
  remove(jid: string, id: string): void {
    const chat = this.items.get(jid); chat?.delete(id);
    if (chat?.size === 0) this.items.delete(jid);
    this.flights.delete(this.key(jid, id));
    this.mentions.delete(this.key(jid, id));
    this.linkTokens.delete(this.key(jid, id));
  }
  put(message: Message): void {
    if (!message.from_me || message.kind !== 'text') return;
    const chat = this.items.get(message.chat_jid) ?? new Map<string, Message>();
    const localLink = chat.get(message.id)?.link;
    if (localLink && message.link?.url === localLink.url) {
      message.link = { ...message.link, thumb: localLink.thumb, width: localLink.width, height: localLink.height };
    }
    if (message.status === 'pending' || message.status === 'failed') chat.set(message.id, message);
    else {
      chat.delete(message.id);
      this.mentions.delete(this.key(message.chat_jid, message.id));
      this.linkTokens.delete(this.key(message.chat_jid, message.id));
    }
    if (chat.size) this.items.set(message.chat_jid, chat); else this.items.delete(message.chat_jid);
  }
  merge(jid: string, messages: readonly Message[]): Message[] {
    const merged = new Map(messages.map((message) => [message.id, message]));
    for (const message of this.items.get(jid)?.values() ?? []) {
      const remote = merged.get(message.id);
      if (remote && remote.status !== 'pending' && remote.status !== 'failed') { this.put(remote); continue; }
      merged.set(message.id, remote?.status === 'failed' && message.status !== 'pending' ? remote : message);
    }
    return sortMessages([...merged.values()]);
  }
  async send(message: Message, online: boolean, changed: (message: Message, error: string) => void): Promise<void> {
    const clientId = clientIdFromMessageId(message.id);
    const key = this.key(message.chat_jid, message.id);
    if (!clientId || this.flights.has(key) || !message.text) return;
    if (!online) { const failed = { ...message, status: 'failed' as const }; this.put(failed); changed(failed, 'Sin conexión. Conéctate a WhatsApp para enviar.'); return; }
    const flight = { retry: message.status === 'failed' };
    this.flights.set(key, flight);
    const epoch = this.generation;
    const pending = { ...message, status: 'pending' as const };
    this.put(pending); changed(pending, '');
    const mentions = this.mentions.get(key);
    const linkToken = this.linkTokens.get(key);
    const params: SendTextParams = { chat_jid: message.chat_jid, text: message.text, reply_to: message.quoted?.id ?? null, client_id: clientId,
      ...(message.quoted?.chat_jid ? { reply_chat_jid: message.quoted.chat_jid } : {}),
      ...(mentions && mentions.length > 0 ? { mentions: [...mentions] } : {}),
      ...(linkToken ? { link_preview_token: linkToken } : {}) };
    try {
      const result = await this.sendText(params);
      if (epoch !== this.generation || this.flights.get(key) !== flight) return;
      this.put({ ...message, status: 'sent' });
      changed(result.message, '');
    } catch {
      if (epoch !== this.generation || this.flights.get(key) !== flight) return;
      const failed = { ...message, status: 'failed' as const };
      this.put(failed); changed(failed, 'No se pudo enviar el mensaje. Inténtalo de nuevo.');
    } finally { if (this.flights.get(key) === flight) this.flights.delete(key); }
  }
}
