import { waCopyImage, waShareMedia } from '../lib/tauri/forward';
import { waPersonInfo } from '../lib/tauri/people';
import { isTauriRuntime } from '../lib/platform';
import type { ShareAnchor } from '../types/forward';
import type { Message } from '../types/wa';
import { chatActions } from './chat-actions.svelte';
import { announce, forwarding } from './forward.svelte';
import { authorName } from './group-authors';
import type { MenuAnchor } from './message-menu';
import type { ExtraActionId } from './message-menu-extra';
import { messageSelection } from './message-selection.svelte';
import { setPrivateReply } from './private-reply';

export interface ActionTarget {
  message: Message;
  /** Fotos de la cuadrícula, si la fila agrupa varias. */
  group?: Message[];
  /** Foto pulsada dentro de la cuadrícula. */
  targetId?: string | null;
  anchor: MenuAnchor | null;
}

function shareAnchor(anchor: MenuAnchor | null): ShareAnchor {
  if (!anchor) return { x: 0, y: 0, width: 1, height: 1 };
  if (anchor.kind === 'point') return { x: anchor.x, y: anchor.y, width: 1, height: 1 };
  const { left, top, right, bottom } = anchor.rect;
  return { x: left, y: top, width: right - left, height: bottom - top };
}

async function onFile(id: 'copy-image' | 'share', target: ActionTarget): Promise<void> {
  const item = target.group?.find((message) => message.id === target.targetId) ?? target.message;
  if (!isTauriRuntime()) { announce('En la demostración no se copian ni comparten archivos.'); return; }
  try {
    if (id === 'copy-image') {
      await waCopyImage(item.chat_jid, item.id);
      announce('Imagen copiada');
    } else {
      await waShareMedia(item.chat_jid, item.id, shareAnchor(target.anchor),
        item.kind === 'document' ? item.media?.file_name || null : null);
    }
  } catch {
    announce(id === 'share' ? 'No se pudo compartir el archivo.' : 'No se pudo copiar la imagen.', true);
  }
}

/** Abre el chat del autor, con o sin su mensaje citado. */
async function openAuthorChat(message: Message, quote: boolean): Promise<void> {
  let jid = message.sender_jid;
  if (isTauriRuntime()) {
    try { jid = (await waPersonInfo(jid)).jid || jid; } catch { /* Se abre con el identificador del mensaje. */ }
  }
  if (quote) setPrivateReply(jid, message);
  window.dispatchEvent(new CustomEvent('wa-chat-open', { detail: { chatJid: jid, name: authorName(message) } }));
}

export function runExtraAction(id: ExtraActionId, target: ActionTarget): void {
  const row = target.group?.length ? target.group : [target.message];
  switch (id) {
    case 'forward': forwarding.open(row); break;
    case 'select': messageSelection.start(target.message.chat_jid, row); break;
    case 'copy-image':
    case 'share': void onFile(id, target); break;
    case 'reply-private': void openAuthorChat(target.message, true); break;
    case 'message-person': void openAuthorChat(target.message, false); break;
    case 'edit': chatActions.startEdit(target.message); break;
    case 'pin': chatActions.open({ type: 'pin', message: target.message }); break;
    case 'unpin': void chatActions.pin(target.message, 0); break;
    case 'info': chatActions.open({ type: 'info', message: target.message }); break;
    case 'delete': chatActions.open({ type: 'delete', messages: row }); break;
  }
}
