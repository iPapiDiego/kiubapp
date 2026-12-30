/**
 * Cola de los envíos nuevos (encuestas, ubicación, contactos y stickers).
 * Conserva el orden por chat, deduplica por `clientId` en vuelo y libera el
 * texto retenido del mismo chat antes de cada envío.
 */
import { createSendQueue } from './conversation-send-queue';
import { releaseSend } from './undo-send';
import { waitForPendingLinkSend } from './link-preview-session';

export class RichOutbox {
  private queue = createSendQueue();
  private flights = new Map<string, Promise<unknown>>();
  private generation = 0;

  /** Bloqueo o cambio de cuenta: nada encolado sale y lo que vuelva resuelve null. */
  clear(): void {
    this.generation += 1;
    this.flights.clear();
  }

  /**
   * Encola `task` en el turno del chat. Dos llamadas con el mismo `clientId`
   * mientras la primera sigue en vuelo comparten promesa y no repiten el envío.
   */
  run<T>(jid: string, clientId: string, task: () => Promise<T> | T): Promise<T | null> {
    const key = `${jid}\0${clientId}`;
    const existing = this.flights.get(key);
    if (existing) return existing as Promise<T | null>;
    const generation = this.generation;
    let tracked: Promise<T | null> | undefined;
    tracked = this.queue(jid, async (): Promise<T | null> => {
      if (generation !== this.generation) return null;
      try {
        await releaseSend(jid);
      } catch {
        // Un envío retenido que falle no bloquea el nuevo.
      }
      const wait = waitForPendingLinkSend(jid);
      if (wait) await wait;
      if (generation !== this.generation) return null;
      let result: T;
      try {
        result = await task();
      } catch (error) {
        if (generation !== this.generation) return null;
        throw error;
      }
      return generation === this.generation ? result : null;
    }).then(
      (value) => {
        if (this.flights.get(key) === tracked) this.flights.delete(key);
        return value;
      },
      (error) => {
        if (this.flights.get(key) === tracked) this.flights.delete(key);
        throw error;
      },
    );
    this.flights.set(key, tracked);
    return tracked;
  }
}
