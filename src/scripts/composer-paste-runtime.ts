import { waClearDropped, waPasteAttachment } from '../lib/tauri/wa';
import { ATTACHMENT_MAX } from './attachment-send';
import { attachPastedImage, pasteDecision } from './composer-paste';
import { currentConversation } from './conversation-bus';
import { isReadOnlyKind } from './conversation-logic';
import { withoutSending } from './conversation-media-actions';
import { mediaUi } from './conversation-media-state.svelte';

export interface ComposerPasteOptions {
  editing: boolean;
  voiceActive: boolean;
  setError: (message: string) => void;
  /** Inserta texto si Rust confirma que no había imagen pero sí texto. */
  insertText?: (text: string) => void;
}

/** Gestiona Cmd/Ctrl+V: el texto sigue su camino; una imagen se añade a la bandeja. */
export function handleComposerPaste(event: ClipboardEvent, options: ComposerPasteOptions): void {
  const chat = currentConversation();
  const decision = pasteDecision(event.clipboardData, {
    editing: options.editing,
    voiceActive: options.voiceActive,
    readOnly: !chat || isReadOnlyKind(chat.kind),
    attachments: mediaUi.dropped.length,
    max: ATTACHMENT_MAX,
  });
  if (decision !== 'image' || !chat) return;
  event.preventDefault();
  void attachPastedImage({
    chatJid: chat.jid,
    batchId: mediaUi.dropped[0]?.batchId ?? null,
    currentChatJid: () => currentConversation()?.jid ?? null,
    paste: waPasteAttachment,
    clearBatch: (batchId) => waClearDropped(undefined, batchId),
    getDropped: () => mediaUi.dropped,
    setDropped: (files) => { mediaUi.dropped = files; },
    withoutSending,
    setError: options.setError,
    insertText: options.insertText,
  });
}
