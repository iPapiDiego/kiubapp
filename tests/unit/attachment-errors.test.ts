import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  AttachmentCommandError, attachmentErrorCode,
} from '../../src/lib/attachment-error';
import {
  ATTACHMENT_FAILURE_FALLBACK, ATTACHMENT_LIMIT_MB, attachmentFailureText,
  attachmentPickErrorNotice, failedAttachmentsNotice, failedAttachmentError,
  rejectedAttachmentsNotice,
} from '../../src/scripts/attachment-errors';
import { sendDroppedAction, type MediaActionHost } from '../../src/scripts/conversation-media-actions';
import type { Attachment, Message } from '../../src/types/wa';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('códigos y textos de adjuntos (C5)', () => {
  test('reconoce códigos estables en rechazos de invoke, Error u objeto', () => {
    expect(attachmentErrorCode('media_unsupported_format')).toBe('media_unsupported_format');
    expect(attachmentErrorCode(new Error('media_too_large'))).toBe('media_too_large');
    expect(attachmentErrorCode({ message: 'media_offline' })).toBe('media_offline');
    expect(attachmentErrorCode(new AttachmentCommandError('media_too_large'))).toBe('media_too_large');
    expect(attachmentErrorCode(new AttachmentCommandError(null))).toBeNull();
    expect(attachmentErrorCode(new Error('rechazado'))).toBeNull();
    expect(attachmentErrorCode(null)).toBeNull();
  });

  test('mensaje corto con el límite real por tipo', () => {
    expect(attachmentFailureText('image', 'media_unsupported_format')).toBe('Formato no admitido');
    expect(attachmentFailureText('video', 'media_too_large')).toBe('Demasiado grande (máximo 64 MB)');
    expect(attachmentFailureText('audio', 'media_too_large')).toBe('Demasiado grande (máximo 100 MB)');
    expect(attachmentFailureText('document', 'media_too_large')).toBe('Demasiado grande (máximo 100 MB)');
    expect(attachmentFailureText('audio', 'media_offline')).toBe('Sin conexión');
    expect(attachmentFailureText('image', undefined)).toBeNull();
    expect(ATTACHMENT_LIMIT_MB.image).toBe(64);
    expect(ATTACHMENT_LIMIT_MB.document).toBe(100);
  });

  test('desconocido conserva el texto actual', () => {
    expect(failedAttachmentError('image', null)).toBe(ATTACHMENT_FAILURE_FALLBACK);
    expect(attachmentPickErrorNotice('document', new Error('rechazado'))).toBeNull();
    expect(failedAttachmentsNotice([{ kind: 'image', code: null }], 1)).toBe('');
  });

  test('avisa del rechazo parcial al elegir varios archivos', () => {
    expect(rejectedAttachmentsNotice([{ code: 'media_unsupported_format' }], 1))
      .toBe('No se pudo añadir el archivo: formato no admitido.');
    expect(rejectedAttachmentsNotice([
      { code: 'media_unsupported_format' },
      { code: 'media_too_large', limitMb: 64 },
    ], 5)).toBe('2 de 5 archivos no se añadieron: formato no admitido y demasiado grande (máximo 64 MB).');
    expect(rejectedAttachmentsNotice([{ code: 'media_too_large', limitMb: 100 }], 2))
      .toBe('1 de 2 archivos no se añadió: demasiado grande (máximo 100 MB).');
    expect(rejectedAttachmentsNotice([], 3)).toBe('');
    expect(attachmentPickErrorNotice('video', 'media_too_large'))
      .toBe('No se pudo añadir el archivo: demasiado grande (máximo 64 MB).');
  });

  test('avisa de envíos fallidos con motivo y de los parciales', () => {
    expect(failedAttachmentsNotice([{ kind: 'audio', code: 'media_offline' }], 1))
      .toBe('No se envió el archivo: sin conexión.');
    expect(failedAttachmentsNotice([
      { kind: 'image', code: 'media_unsupported_format' },
      { kind: 'document', code: null },
    ], 3)).toBe('2 de 3 archivos no se enviaron: formato no admitido y no se pudo enviar.');
  });
});

describe('envío de adjuntos con motivo tipado', () => {
  function setup(files: Attachment[], errors: Record<number, unknown>) {
    let stateFiles = files;
    let messages: Message[] = [];
    let error = '';
    const host: MediaActionHost = {
      native: true, chatJid: 'demo-a@s.whatsapp.net', isCurrent: () => true,
      getMessages: () => messages, setMessages: (next) => { messages = next; },
      getReply: () => null, clearReply: () => {}, getCaption: () => '', clearDraft: () => {},
      dropped: () => stateFiles, setDropped: (next) => { stateFiles = next; },
      scheduleDemo: () => {}, setError: (message) => { error = message; },
      retriesInBubble: false,
    };
    const send = async (index: number) => {
      if (index in errors) throw errors[index];
      return { message: { id: `ok${index}`, status: 'sent' } as Message };
    };
    return {
      run: () => sendDroppedAction(host, 'document', send as never),
      get files() { return stateFiles; },
      get messages() { return messages; },
      get error() { return error; },
    };
  }

  test('guarda el motivo en la bandeja y en la burbuja', async () => {
    const file = (index: number, kind: Attachment['kind']): Attachment => ({
      batchId: 'demo', index, name: `demo-${index}`, kind, size: 10, preview: null,
    });
    const ctx = setup([file(0, 'image'), file(1, 'document')], {
      0: 'media_too_large', 1: 'media_offline',
    });
    await ctx.run();
    expect(ctx.files.map((item) => item.error)).toEqual([
      'Demasiado grande (máximo 64 MB)', 'Sin conexión',
    ]);
    const failed = ctx.messages.filter((message) => message.status === 'failed');
    expect(failed.map((message) => message.failure)).toEqual(['media_too_large', 'media_offline']);
    expect(ctx.error).toBe('No se envió ningún archivo: demasiado grande (máximo 64 MB) y sin conexión.');
  });

  test('un fallo sin código mantiene el texto actual', async () => {
    const ctx = setup([
      { batchId: 'demo', index: 0, name: 'demo-0', kind: 'image', size: 10, preview: null },
    ], { 0: new Error('rechazado') });
    await ctx.run();
    expect(ctx.files[0]?.error).toBe(ATTACHMENT_FAILURE_FALLBACK);
    expect(ctx.messages[0]?.failure).toBeUndefined();
    expect(ctx.error).toBe('');
  });
});

describe('interfaz de fallos de adjuntos', () => {
  test('AttachmentStatus muestra el motivo y conserva el texto actual como respaldo', () => {
    const source = read('src/components/whatsapp/conversation/AttachmentStatus.svelte');
    expect(source).toContain('attachmentFailureText(message.kind, message.failure)');
    expect(source).toContain("failure ?? 'No se envió'");
  });

  test('la tarjeta de la bandeja pinta el error visible', () => {
    const source = read('src/components/whatsapp/conversation/AttachmentCard.svelte');
    expect(source).toContain('file.error');
    expect(source).toContain('text-error');
  });
});
