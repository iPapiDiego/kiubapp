import type { PersistedDraft } from '../lib/tauri/wa-drafts';
import type { MentionEntry } from './mentions-compose';

interface Host {
  generation(): Promise<[number, number]>;
  read(generation: number, jid: string): Promise<PersistedDraft | null>;
  write(generation: number, revision: number, draft: PersistedDraft, immediate: boolean): Promise<void>;
  getText(jid: string): string;
  setText(jid: string, text: string): void;
  getMentions(jid: string, text: string): MentionEntry[];
  setMentions(jid: string, text: string, entries: MentionEntry[]): void;
  isCurrent(jid: string): boolean;
  isLocked(): boolean;
  restored(jid: string): void;
}

/** Coordina la interfaz con la cola privada del proceso nativo. */
export class DraftPersistence {
  private generation: number | null = null;
  private epoch = 0;
  private sequence = 0;
  private wireSequence = 0;
  private revisions = new Map<string, number>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private dirty = new Set<string>();
  /** Chats cuyo borrador guardado aún no se conoce: no se puede dar por inexistente. */
  private unread = new Set<string>();
  /** Lecturas fallidas que se repiten una vez al conectar. */
  private retryable = new Set<string>();
  /** Envíos retenidos por «Deshacer envío», por chat y en orden de salida. */
  private held = new Map<string, { id: string; text: string; mentions: MentionEntry[] }[]>();
  private disposed = false;
  constructor(private host: Host) {}

  async start(): Promise<void> {
    const epoch = this.epoch;
    try {
      const [generation, revision] = await this.host.generation();
      if (this.epoch === epoch && !this.disposed && !this.host.isLocked()) { this.generation = generation; this.wireSequence = Math.max(this.wireSequence, revision); }
    } catch { /* Writing and sending remain available when persistence fails. */ }
  }

  /** Borrador completo: retenidos (con lo deshecho delante) y luego el cuadro. */
  compose(jid: string, items = this.held.get(jid) ?? []): { text: string; mentions: MentionEntry[] } {
    const visible = this.host.getText(jid);
    const parts = [...items, ...(visible.trim() ? [{ text: visible, mentions: this.host.getMentions(jid, visible) }] : [])];
    let text = '';
    const mentions: MentionEntry[] = [];
    for (const part of parts) {
      const offset = text ? text.length + 1 : 0;
      text = text ? `${text}\n${part.text}` : part.text;
      mentions.push(...part.mentions.map((m) => ({ ...m, start: m.start + offset, end: m.end + offset })));
    }
    return { text, mentions };
  }

  hold(jid: string, id: string, text: string, mentions: MentionEntry[]): void {
    this.held.set(jid, [...(this.held.get(jid) ?? []), { id, text, mentions }]);
  }

  /** El envío ya se entregó: el borrador retenido se sustituye por lo que haya en el cuadro. */
  unhold(jid: string, id: string): void {
    const rest = (this.held.get(jid) ?? []).filter((item) => item.id !== id);
    if (rest.length) this.held.set(jid, rest); else this.held.delete(jid);
    if (this.disposed) return;
    this.revisions.set(jid, ++this.sequence);
    this.send(jid, true);
  }

  /** Devuelve al cuadro un envío deshecho, delante de lo que la persona haya escrito después. */
  restore(jid: string, id: string): void {
    const items = this.held.get(jid) ?? [];
    const item = items.find((entry) => entry.id === id);
    if (!item) return;
    const joined = this.compose(jid, [item]);
    const rest = items.filter((entry) => entry !== item);
    if (rest.length) this.held.set(jid, rest); else this.held.delete(jid);
    this.host.setMentions(jid, joined.text, joined.mentions);
    this.set(jid, joined.text);
    this.flush(jid);
  }

  open(jid: string, retry = false): void {
    const epoch = this.epoch;
    const revision = this.revisions.get(jid) ?? 0;
    this.unread.add(jid);
    // Solo si nadie ha escrito ni cambiado de cuenta mientras tanto.
    const failed = (): void => {
      if (!retry && this.epoch === epoch && (this.revisions.get(jid) ?? 0) === revision) this.retryable.add(jid);
    };
    void (async () => {
      if (this.generation === null) await this.start();
      const generation = this.generation;
      if (generation === null) { failed(); return; }
      if (this.host.isLocked()) return;
      try {
        const draft = await this.host.read(generation, jid);
        if (this.epoch === epoch) { this.unread.delete(jid); this.retryable.delete(jid); }
        if (!draft || this.disposed || this.epoch !== epoch || this.host.isLocked()
          || !this.host.isCurrent(jid) || (this.revisions.get(jid) ?? 0) !== revision
          || this.host.getText(jid) || this.held.has(jid)) return;
        this.host.setMentions(jid, draft.text, draft.mentions);
        this.host.setText(jid, draft.text);
        this.host.restored(jid);
      } catch { failed(); /* A draft read must not block the conversation. */ }
    })();
  }

  /** Al conectar repite, una sola vez, la lectura que no llegó a tiempo. */
  connected(jid: string | undefined): void {
    if (jid && this.retryable.delete(jid)) this.open(jid, true);
  }

  set(jid: string, text: string): void {
    if (!jid || this.disposed) return;
    this.host.setText(jid, text);
    this.unread.delete(jid);
    this.retryable.delete(jid);
    this.dirty.add(jid);
    this.revisions.set(jid, ++this.sequence);
    this.cancel(jid);
    this.timers.set(jid, setTimeout(() => this.send(jid, false), 150));
  }

  clear(jid: string): void {
    if (!jid || this.disposed) return;
    this.cancel(jid);
    this.dirty.delete(jid);
    // Sin haber leído ni escrito nada, borrar pisaría un borrador que no se ha visto.
    if (this.unread.has(jid) && !this.host.getText(jid)) return;
    this.unread.delete(jid);
    this.host.setText(jid, '');
    this.revisions.set(jid, ++this.sequence);
    this.send(jid, true);
  }

  flush(jid: string): void {
    if (!this.dirty.delete(jid)) return;
    this.cancel(jid);
    this.send(jid, true);
  }

  flushAll(): void { for (const jid of [...this.dirty]) this.flush(jid); }
  reset(): void {
    this.epoch++;
    this.generation = null;
    for (const jid of [...this.timers.keys()]) this.cancel(jid);
    this.revisions.clear();
    this.dirty.clear();
    this.unread.clear();
    this.retryable.clear();
    this.held.clear();
  }
  dispose(): void { this.flushAll(); this.disposed = true; }

  private cancel(jid: string): void {
    const timer = this.timers.get(jid);
    if (timer !== undefined) clearTimeout(timer);
    this.timers.delete(jid);
  }
  private send(jid: string, immediate: boolean): void {
    this.cancel(jid);
    if (this.host.isLocked()) return;
    if (this.generation === null) {
      const epoch = this.epoch; const revision = this.revisions.get(jid);
      void this.start().then(() => {
        if (this.generation !== null && this.epoch === epoch && this.revisions.get(jid) === revision) this.send(jid, immediate);
      });
      return;
    }
    const draft = { chat_jid: jid, ...this.compose(jid) };
    if (this.revisions.has(jid)) void this.host.write(this.generation, ++this.wireSequence, draft, immediate).catch(() => {});
  }
}
