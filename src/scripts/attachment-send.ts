import type { Attachment } from '../types/wa';

/** Tope de adjuntos en la bandeja (el mismo que aplica Rust). */
export const ATTACHMENT_MAX = 20;

export interface AttachmentPlan {
  items: { file: Attachment; caption: string | null }[];
  trailingText: string | null;
}

/**
 * El texto va como pie del primer archivo que lo admite (foto, video o documento).
 * Si no hay ninguno (solo audios o nada), sale como mensaje aparte.
 */
export function planAttachmentSend(files: Attachment[], text: string): AttachmentPlan {
  const value = text.trim() || null;
  const target = value === null ? -1 : files.findIndex((file) => file.kind !== 'audio');
  return {
    items: files.map((file, index) => ({ file, caption: index === target ? value : null })),
    trailingText: target === -1 ? value : null,
  };
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${Math.floor(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
