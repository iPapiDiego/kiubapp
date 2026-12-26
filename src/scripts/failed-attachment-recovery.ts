interface Host<T> {
  load(jid: string): Promise<T[]>;
  isCurrent(jid: string): boolean;
  locked(): boolean;
  apply(jid: string, records: T[]): void;
}

/** Descarta lecturas tardías al cambiar de chat, bloquear o cambiar de cuenta. */
export class FailedRecovery<T> {
  private revision = 0;
  constructor(private host: Host<T>) {}
  invalidate(): void { this.revision++; }
  async open(jid: string): Promise<void> {
    const revision = ++this.revision;
    try {
      const records = await this.host.load(jid);
      if (revision === this.revision && !this.host.locked() && this.host.isCurrent(jid)) this.host.apply(jid, records);
    } catch { /* Los fallos de recuperación no bloquean la conversación. */ }
  }
}
