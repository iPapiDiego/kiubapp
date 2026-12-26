import type { Attachment, AttachmentPickResult } from '../types/wa';
import { attachmentPickErrorNotice, rejectedAttachmentsNotice } from './attachment-errors';

export interface PasteClipboard {
  getData?: (format: string) => string;
  types?: readonly string[] | ArrayLike<string>;
}

/** Texto que trae el portapapeles del evento `paste` (vacío si no hay). */
export function clipboardPlainText(data: PasteClipboard | null | undefined): string {
  if (!data || typeof data.getData !== 'function') return '';
  return data.getData('text/plain') || data.getData('text') || '';
}

/** Finder/Linux marcan `Files` en los tipos aunque añadan el nombre como texto. */
export function clipboardHasFiles(data: Pick<PasteClipboard, 'types'> | null | undefined): boolean {
  if (!data?.types) return false;
  return Array.from(data.types).includes('Files');
}

export interface PasteGuard {
  editing: boolean;
  voiceActive: boolean;
  readOnly: boolean;
  attachments: number;
  max: number;
}

export type PasteDecision = 'text' | 'image' | 'ignored';

/** Decide si el pegado sigue el camino normal del texto, pide los datos a Rust o se ignora. */
export function pasteDecision(
  data: PasteClipboard | null | undefined,
  guard: PasteGuard,
): PasteDecision {
  if (!clipboardHasFiles(data) && clipboardPlainText(data).trim().length > 0) return 'text';
  if (guard.editing || guard.voiceActive || guard.readOnly) return 'ignored';
  if (guard.attachments >= guard.max) return 'ignored';
  return 'image';
}

/** Aviso de rechazo de la imagen pegada con los textos existentes de adjuntos. */
export function pasteRejectedNotice(result: Pick<AttachmentPickResult, 'rejected' | 'selected'>): string {
  const rejected = Array.isArray(result.rejected) ? result.rejected : [];
  const selected = typeof result.selected === 'number' && result.selected > 0
    ? result.selected
    : rejected.length;
  return rejectedAttachmentsNotice(rejected, selected);
}

export const PASTE_FAILURE_FALLBACK = 'No se pudieron adjuntar los archivos.';

/** Texto de error al fallar el comando de pegar; conserva los códigos estables. */
export function pasteErrorMessage(error: unknown): string {
  return attachmentPickErrorNotice('image', error) ?? PASTE_FAILURE_FALLBACK;
}

export interface PasteResult extends AttachmentPickResult {
  /** Texto que había en el portapapeles cuando no se encontró imagen ni archivo. */
  text?: string;
}

export interface PasteAttachmentDeps {
  chatJid: string;
  batchId: string | null;
  currentChatJid: () => string | null;
  paste: (chatJid: string, batchId: string | null) => Promise<PasteResult>;
  clearBatch: (batchId: string) => Promise<void>;
  getDropped: () => Attachment[];
  setDropped: (files: Attachment[]) => void;
  withoutSending: (files: Attachment[]) => Attachment[];
  setError: (message: string) => void;
  insertText?: (text: string) => void;
}

/**
 * Pide a Rust la imagen del portapapeles y actualiza la bandeja si el chat no cambió.
 * Devuelve true si se añadió un adjunto.
 */
export async function attachPastedImage(deps: PasteAttachmentDeps): Promise<boolean> {
  deps.setError('');
  try {
    const result = await deps.paste(deps.chatJid, deps.batchId);
    const files = Array.isArray(result?.files) ? result.files : [];
    const rejected = Array.isArray(result?.rejected) ? result.rejected : [];
    const selected = typeof result?.selected === 'number' && result.selected >= 0
      ? result.selected
      : files.length + rejected.length;
    if (deps.currentChatJid() !== deps.chatJid) {
      const batchId = files[0]?.batchId;
      if (batchId) await deps.clearBatch(batchId).catch(() => {});
      return false;
    }
    if (typeof result?.text === 'string' && result.text.length > 0) {
      deps.insertText?.(result.text);
      return false;
    }
    if (selected === 0 && rejected.length === 0) return false;
    const notice = pasteRejectedNotice({ rejected, selected });
    if (files.length > 0 || deps.getDropped().length === 0) {
      deps.setDropped(deps.withoutSending(files));
    }
    if (notice) deps.setError(notice);
    return rejected.length === 0 && files.length > 0;
  } catch (error) {
    if (deps.currentChatJid() === deps.chatJid) deps.setError(pasteErrorMessage(error));
    return false;
  }
}
