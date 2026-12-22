/**
 * Turnos de envío por chat: lo que se pulsa después sale después.
 * Sin nada pendiente, la tarea arranca en el acto.
 */
export function createSendQueue() {
  const tails = new Map<string, Promise<unknown>>();
  return function run<T>(jid: string, task: () => Promise<T> | T): Promise<T> {
    const previous = tails.get(jid);
    const current = previous
      ? previous.then(task)
      : new Promise<T>((done) => done(task()));
    const tail = current.catch(() => {}).then(() => {
      if (tails.get(jid) === tail) tails.delete(jid);
    });
    tails.set(jid, tail);
    return current;
  };
}
