import { waMessagesSearch } from '../lib/tauri/wa';
import type { MessageSearchResult, MessagesSearchParams, MessagesSearchResult } from '../types/wa';

/** Búsqueda paginada: cada consulta invalida respuestas y temporizadores anteriores. */
export class ConversationSearch {
  private revision = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  results: MessageSearchResult[] = [];
  cursor: string | null = null;
  loading = false;
  error = false;
  query = '';
  index = -1;
  constructor(private chatJid: string, private changed: () => void,
    private search: (params: MessagesSearchParams) => Promise<MessagesSearchResult> = waMessagesSearch) {}
  reset(): void {
    this.revision++; clearTimeout(this.timer); this.results = []; this.cursor = null;
    this.loading = false; this.error = false; this.query = ''; this.index = -1; this.changed();
  }
  setQuery(query: string): void {
    this.reset(); this.query = query.trim().slice(0, 100);
    if ([...this.query].length < 2) { this.changed(); return; }
    this.loading = true; this.changed();
    const revision = this.revision;
    this.timer = setTimeout(() => void this.load(revision, null), 250);
  }
  async load(revision = this.revision, before: string | null = this.cursor): Promise<void> {
    if ([...this.query].length < 2 || (before !== null && this.loading)) return;
    this.loading = true; this.error = false; this.changed();
    try {
      const result = await this.search({ chat_jid: this.chatJid, text: this.query, before, limit: 20 });
      if (revision !== this.revision) return;
      const items = new Map((before ? this.results : []).map((item) => [item.id, item]));
      result.results.forEach((item) => items.set(item.id, item));
      this.results = [...items.values()]; this.cursor = result.next_cursor;
    } catch { if (revision === this.revision) this.error = true; }
    finally { if (revision === this.revision) { this.loading = false; this.changed(); } }
  }
  async move(delta: number): Promise<MessageSearchResult | null> {
    if (delta > 0 && this.index >= this.results.length - 1 && this.cursor) await this.load();
    if (!this.results.length) return null;
    this.index = Math.max(0, Math.min(this.results.length - 1, this.index + delta));
    this.changed(); return this.results[this.index] ?? null;
  }
  select(index: number): MessageSearchResult | null {
    this.index = index; this.changed(); return this.results[index] ?? null;
  }
}

/** Texto del contador: recuento antes de moverse y posición después. */
export function searchStatusText(
  resultCount: number,
  index: number,
  hasMore: boolean,
): string {
  if (!Number.isFinite(resultCount) || resultCount <= 0) return '';
  const count = Math.floor(resultCount);
  if (index < 0) {
    const word = count === 1 ? 'resultado' : 'resultados';
    return `${count}${hasMore ? '+' : ''} ${word}`;
  }
  const current = Math.min(count, Math.max(1, Math.floor(index) + 1));
  return `${current} de ${count}${hasMore ? '+' : ''}`;
}

/** Devuelve trozos de texto seguros, incluso cuando la coincidencia omite tildes. */
export function searchExcerpt(text: string, query: string): [string, string, string] {
  const fold = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const chars = Array.from(text); const needle = fold(query);
  for (let start = 0; start < chars.length && needle; start++) {
    let end = start; let value = '';
    while (end < chars.length && value.length < needle.length) value += fold(chars[end++]!);
    if (value === needle) return [chars.slice(0, start).join(''), chars.slice(start, end).join(''), chars.slice(end).join('')];
  }
  return [text, '', ''];
}
