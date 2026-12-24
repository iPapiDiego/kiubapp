import type { Message } from '../types/wa';

let pending: { jid: string; message: Message } | null = null;

/** Deja la cita preparada para el chat de su autor. */
export function setPrivateReply(jid: string, message: Message): void {
  pending = { jid, message };
}

/** La entrega solo a ese chat; abrir cualquier otro la descarta. */
export function takePrivateReply(jid: string): Message | null {
  const found = pending?.jid === jid ? pending.message : null;
  pending = null;
  return found;
}
