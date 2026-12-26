import { attachmentErrorCode } from '../lib/attachment-error';
import type {
  AttachmentErrorCode, AttachmentKind, AttachmentRejected, MessageKind,
} from '../types/wa';

/** Límites reales por tipo (MiB), iguales a `wa_attachment.rs` y `validate.go`. */
export const ATTACHMENT_LIMIT_MB: Record<AttachmentKind, number> = {
  image: 64,
  video: 64,
  audio: 100,
  document: 100,
};

export const ATTACHMENT_FAILURE_FALLBACK = 'No se pudo enviar. Inténtalo de nuevo.';

export function attachmentLimitMb(kind: string | undefined): number {
  return kind && kind in ATTACHMENT_LIMIT_MB ? ATTACHMENT_LIMIT_MB[kind as AttachmentKind] : 100;
}

/** Texto corto del motivo; null cuando el error no tiene un código conocido. */
export function attachmentFailureText(
  kind: AttachmentKind | MessageKind | string | undefined,
  code: AttachmentErrorCode | null | undefined,
): string | null {
  if (!code) return null;
  switch (code) {
    case 'media_unsupported_format':
      return 'Formato no admitido';
    case 'media_too_large':
      return `Demasiado grande (máximo ${attachmentLimitMb(kind)} MB)`;
    case 'media_offline':
      return 'Sin conexión';
  }
}

function failurePhrase(kind: string | undefined, code: AttachmentErrorCode | null): string | null {
  const text = attachmentFailureText(kind, code);
  return text ? text.charAt(0).toLowerCase() + text.slice(1) : null;
}

/** Mensaje para la tarjeta de la bandeja o la burbuja; sin código, el texto actual. */
export function attachmentSendErrorText(
  kind: AttachmentKind,
  error: unknown,
  fallback = ATTACHMENT_FAILURE_FALLBACK,
): string {
  return attachmentFailureText(kind, attachmentErrorCode(error)) ?? fallback;
}

function rejectionReason(item: AttachmentRejected): string {
  switch (item.code) {
    case 'media_too_large':
      return `demasiado grande (máximo ${item.limitMb ?? 100} MB)`;
    case 'media_offline':
      return 'sin conexión';
    default:
      return 'formato no admitido';
  }
}

/**
 * Aviso de la bandeja cuando el selector o el arrastre rechazan archivos. Si solo
 * se rechaza una parte de la selección, lo dice con el recuento.
 */
export function rejectedAttachmentsNotice(
  rejected: AttachmentRejected[] | null | undefined,
  selected: number,
): string {
  if (!Array.isArray(rejected) || rejected.length === 0) return '';
  const count = rejected.length;
  const total = Math.max(Number.isFinite(selected) ? selected : count, count);
  const reasons: string[] = [];
  for (const item of rejected) {
    const reason = rejectionReason(item);
    if (!reasons.includes(reason)) reasons.push(reason);
  }
  const detail = reasons.join(' y ');
  if (total > count) {
    return `${count} de ${total} archivos no se ${count === 1 ? 'añadió' : 'añadieron'}: ${detail}.`;
  }
  if (total === 1) return `No se pudo añadir el archivo: ${detail}.`;
  return `No se añadió ningún archivo: ${detail}.`;
}

/** Error al abrir el selector: motivo conocido o null para el texto de siempre. */
export function attachmentPickErrorNotice(kind: AttachmentKind, error: unknown): string | null {
  const phrase = failurePhrase(kind, attachmentErrorCode(error));
  return phrase ? `No se pudo añadir el archivo: ${phrase}.` : null;
}

export interface FailedAttachment {
  kind: AttachmentKind;
  code: AttachmentErrorCode | null;
}

/** Aviso breve al fallar envíos; vacío si ningún fallo tiene motivo conocido. */
export function failedAttachmentsNotice(failed: FailedAttachment[], total: number): string {
  if (failed.length === 0) return '';
  const phrases: string[] = [];
  let known = false;
  for (const item of failed) {
    const phrase = failurePhrase(item.kind, item.code);
    if (phrase) {
      known = true;
      if (!phrases.includes(phrase)) phrases.push(phrase);
    }
  }
  if (!known) return '';
  if (failed.some((item) => !item.code) && !phrases.includes('no se pudo enviar')) {
    phrases.push('no se pudo enviar');
  }
  const detail = phrases.join(' y ');
  if (failed.length < total) {
    return `${failed.length} de ${total} archivos no se ${failed.length === 1 ? 'envió' : 'enviaron'}: ${detail}.`;
  }
  if (total === 1) return `No se envió el archivo: ${detail}.`;
  return `No se envió ningún archivo: ${detail}.`;
}

export function failedAttachmentError(kind: AttachmentKind, code: AttachmentErrorCode | null): string {
  return attachmentFailureText(kind, code) ?? ATTACHMENT_FAILURE_FALLBACK;
}
