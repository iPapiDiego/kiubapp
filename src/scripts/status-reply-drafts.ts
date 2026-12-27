/** Borradores de respuesta por estado (jid:item) para conservar lo escrito al volver o cambiar. */
export class StatusReplyDrafts {
  #drafts = new Map<string, string>();

  save(key: string, text: string): void {
    if (!key) return;
    if (text.trim() !== '') this.#drafts.set(key, text);
    else this.#drafts.delete(key);
  }

  get(key: string): string {
    return this.#drafts.get(key) ?? '';
  }

  delete(key: string): void {
    this.#drafts.delete(key);
  }

  clear(): void {
    this.#drafts.clear();
  }
}
