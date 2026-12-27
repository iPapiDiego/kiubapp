import { waClearDropped, waPasteAttachment } from '../lib/tauri/wa';
import { ATTACHMENT_MAX } from './attachment-send';
import { attachPastedImage, pasteDecision } from './composer-paste';
import { currentConversation } from './conversation-bus';
import { isReadOnlyKind } from './conversation-logic';
import { withoutSending } from './conversation-media-actions';
import { mediaUi } from './conversation-media-state.svelte';

export interface ComposerPasteOptions {
  /** Chat de este cuadro; si falta, el chat abierto (un solo panel). */
  chatJid?: string;
  editing: boolean;
  voiceActive: boolean;
  setError: (message: string) => void;
  /** Inserta texto si Rust confirma que no había imagen pero sí texto. */
  insertText?: (text: string) => void;
}

function ownedDropped(jid: string) {
  if (mediaUi.droppedChatJid === undefined) return mediaUi.dropped;
  return mediaUi.droppedChatJid === jid ? mediaUi.dropped : [];
}

function setOwnedDropped(jid: string, files: typeof mediaUi.dropped): void {
  mediaUi.dropped = files;
  mediaUi.droppedChatJid = files.length > 0 ? jid : undefined;
}

/** Gestiona Cmd/Ctrl+V: el texto sigue su camino; una imagen se añade a la bandeja. */
export function handleComposerPaste(event: ClipboardEvent, options: ComposerPasteOptions): void {
  const active = currentConversation();
  const chatJid = options.chatJid ?? active?.jid ?? null;
  const readOnly = active && active.jid === chatJid
    ? isReadOnlyKind(active.kind)
    : !options.chatJid;
  const dropped = chatJid ? ownedDropped(chatJid) : [];
  const decision = pasteDecision(event.clipboardData, {
    editing: options.editing,
    voiceActive: options.voiceActive,
    readOnly,
    attachments: dropped.length,
    max: ATTACHMENT_MAX,
  });
  if (decision !== 'image' || !chatJid) return;
  // La bandeja es una sola: si es de otro chat, se avisa y no se mezcla nada.
  if (mediaUi.dropped.length > 0 && mediaUi.droppedChatJid
    && mediaUi.droppedChatJid !== chatJid) {
    event.preventDefault();
    options.setError('Envía o quita antes los adjuntos del otro chat.');
    return;
  }
  event.preventDefault();
  void attachPastedImage({
    chatJid,
    batchId: dropped[0]?.batchId ?? null,
    currentChatJid: () => options.chatJid ?? currentConversation()?.jid ?? null,
    paste: waPasteAttachment,
    clearBatch: (batchId) => waClearDropped(undefined, batchId),
    getDropped: () => ownedDropped(chatJid),
    setDropped: (files) => { setOwnedDropped(chatJid, files); },
    withoutSending,
    setError: options.setError,
    insertText: options.insertText,
  });
}
