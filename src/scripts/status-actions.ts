import { postTextStatus, replyStatus as sendStatusReply } from './f5-data';
import { statusPostError, statusReplyError } from './status-logic';

export type StatusActionResult =
  | { kind: 'invalid'; message: string }
  | { kind: 'ok'; message: string }
  | { kind: 'cancelled'; message: string }
  | { kind: 'error'; message: string };

/** Envía la respuesta a un estado; los errores se devuelven listos para mostrar. */
export async function sendStatusReplyText(input: {
  jid: string;
  id: string;
  text: string;
}): Promise<StatusActionResult> {
  const validation = statusReplyError(input.text);
  if (validation) return { kind: 'invalid', message: validation };
  try {
    await sendStatusReply({
      jid: input.jid,
      id: input.id,
      text: input.text.trim(),
      client_id: crypto.randomUUID(),
    });
    return { kind: 'ok', message: 'Respuesta enviada.' };
  } catch {
    return { kind: 'error', message: 'No se pudo enviar la respuesta.' };
  }
}

/** Publica un estado de texto; false al cancelar la confirmación nativa. */
export async function publishTextStatus(input: {
  text: string;
  background: string;
}): Promise<StatusActionResult> {
  const validation = statusPostError(input.text);
  if (validation) return { kind: 'invalid', message: validation };
  try {
    const ok = await postTextStatus({
      text: input.text.trim(),
      background: input.background,
      client_id: crypto.randomUUID(),
    });
    if (!ok) return { kind: 'cancelled', message: 'Publicación cancelada.' };
    return { kind: 'ok', message: 'Estado publicado.' };
  } catch {
    return { kind: 'error', message: 'No se pudo publicar el estado.' };
  }
}
