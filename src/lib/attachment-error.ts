import type { AttachmentErrorCode } from '../types/wa';

/** Códigos estables que comparten el sidecar Go, Rust y la interfaz. */
export const ATTACHMENT_ERROR_CODES: readonly AttachmentErrorCode[] = [
  'media_unsupported_format',
  'media_too_large',
  'media_offline',
];

export function isAttachmentErrorCode(value: unknown): value is AttachmentErrorCode {
  return typeof value === 'string' && (ATTACHMENT_ERROR_CODES as readonly string[]).includes(value);
}

/** Error tipado de los comandos de adjuntos; conserva el código estable del backend. */
export class AttachmentCommandError extends Error {
  readonly code: AttachmentErrorCode | null;

  constructor(code: AttachmentErrorCode | null) {
    super(code ?? 'attachment_command_failed');
    this.name = 'AttachmentCommandError';
    this.code = code;
  }
}

function errorText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object') {
    return Object.values(error as Record<string, unknown>)
      .filter((value): value is string => typeof value === 'string')
      .join(' ');
  }
  return '';
}

/** Extrae el código de un rechazo de invoke, un Error o un valor serializado. */
export function attachmentErrorCode(error: unknown): AttachmentErrorCode | null {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (isAttachmentErrorCode(code)) return code;
  }
  const text = errorText(error);
  for (const code of ATTACHMENT_ERROR_CODES) {
    if (text.includes(code)) return code;
  }
  return null;
}
