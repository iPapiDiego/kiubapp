import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  attachPastedImage, clipboardPlainText, pasteDecision, pasteErrorMessage,
  pasteRejectedNotice, PASTE_FAILURE_FALLBACK,
} from '../../src/scripts/composer-paste';
import type { Attachment, AttachmentPickResult } from '../../src/types/wa';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const clipboard = (values: Record<string, string>) => ({ getData: (type: string) => values[type] ?? '' });
const guard = (overrides = {}) => ({
  editing: false, voiceActive: false, readOnly: false, attachments: 0, max: 20, ...overrides,
});
const photo = (overrides: Partial<Attachment> = {}): Attachment => ({
  batchId: 'b1', index: 0, name: 'imagen-pegada.png', kind: 'image', size: 94,
  preview: { url: 'asset://x', mime: 'image/png' }, ...overrides,
});

describe('pegar imágenes en el compositor (T3b)', () => {
  test('P2: el texto no vacío gana a la imagen; el texto vacío deja pasar la imagen', () => {
    expect(pasteDecision(clipboard({ 'text/plain': 'hola', 'image/png': 'x' }), guard())).toBe('text');
    expect(pasteDecision(clipboard({ 'text/plain': '  hola  ' }), guard({ editing: true }))).toBe('text');
    expect(pasteDecision(clipboard({ 'text/plain': '', 'text/html': '<img>' }), guard())).toBe('image');
    expect(pasteDecision(clipboard({ 'text/plain': '   ' }), guard())).toBe('image');
    expect(pasteDecision(null, guard())).toBe('image');
    expect(clipboardPlainText(clipboard({ 'text/plain': 'a' }))).toBe('a');
  });

  test('P1/P5: solo con imagen y sin bloqueo; respeta edición, voz, solo lectura y tope 20', () => {
    const data = clipboard({});
    expect(pasteDecision(data, guard())).toBe('image');
    expect(pasteDecision(data, guard({ editing: true }))).toBe('ignored');
    expect(pasteDecision(data, guard({ voiceActive: true }))).toBe('ignored');
    expect(pasteDecision(data, guard({ readOnly: true }))).toBe('ignored');
    expect(pasteDecision(data, guard({ attachments: 19 }))).toBe('image');
    expect(pasteDecision(data, guard({ attachments: 20 }))).toBe('ignored');
    expect(pasteDecision(data, guard({ attachments: 25 }))).toBe('ignored');
  });

  test('rechazos y errores usan los textos existentes de attachment-errors', () => {
    expect(pasteRejectedNotice({ rejected: [{ code: 'media_unsupported_format' }], selected: 1 }))
      .toBe('No se pudo añadir el archivo: formato no admitido.');
    expect(pasteRejectedNotice({ rejected: [{ code: 'media_too_large', limitMb: 64 }], selected: 1 }))
      .toBe('No se pudo añadir el archivo: demasiado grande (máximo 64 MB).');
    expect(pasteErrorMessage('media_unsupported_format'))
      .toBe('No se pudo añadir el archivo: formato no admitido.');
    expect(pasteErrorMessage('media_too_large'))
      .toBe('No se pudo añadir el archivo: demasiado grande (máximo 64 MB).');
    expect(pasteErrorMessage(new Error('rechazado'))).toBe(PASTE_FAILURE_FALLBACK);
  });

  test('P1/P5: añade al lote del chat actual sin enviar y conserva el lote previo', async () => {
    let dropped: Attachment[] = [photo({ batchId: 'b1', index: 0 })];
    const calls: [string, string | null][] = [];
    const errors: string[] = [];
    const result: AttachmentPickResult = {
      files: [
        photo({ batchId: 'b1', index: 0 }),
        photo({ batchId: 'b1', index: 1, name: 'imagen-pegada.jpg' }),
      ],
      rejected: [], selected: 1,
    };
    const added = await attachPastedImage({
      chatJid: '123@s.whatsapp.net', batchId: 'b1', currentChatJid: () => '123@s.whatsapp.net',
      paste: async (jid, batch) => { calls.push([jid, batch]); return result; },
      clearBatch: async () => { throw new Error('no debería'); },
      getDropped: () => dropped, setDropped: (files) => { dropped = files; },
      withoutSending: (files) => files, setError: (message) => errors.push(message),
    });
    expect(added).toBe(true);
    expect(calls).toEqual([['123@s.whatsapp.net', 'b1']]);
    expect(dropped).toHaveLength(2);
    expect(errors).toEqual(['']);
  });

  test('P4/P5: rechazo avisa y conserva la bandeja; error de IPC se traduce', async () => {
    const previous = [photo()];
    let dropped = previous;
    let error = 'anterior';
    const base = {
      chatJid: '123@s.whatsapp.net', batchId: 'b1', currentChatJid: () => '123@s.whatsapp.net',
      clearBatch: async () => {}, getDropped: () => dropped,
      setDropped: (files: Attachment[]) => { dropped = files; },
      withoutSending: (files: Attachment[]) => files, setError: (message: string) => { error = message; },
    };
    let added = await attachPastedImage({
      ...base,
      paste: async () => ({ files: previous, rejected: [{ code: 'media_too_large', limitMb: 64 }], selected: 1 }),
    });
    expect(added).toBe(false);
    expect(dropped).toBe(previous);
    expect(error).toBe('No se pudo añadir el archivo: demasiado grande (máximo 64 MB).');

    added = await attachPastedImage({
      ...base,
      paste: async () => { throw 'media_unsupported_format'; },
    });
    expect(added).toBe(false);
    expect(error).toBe('No se pudo añadir el archivo: formato no admitido.');
  });

  test('P4/P5: si el chat cambió durante la lectura, limpia el lote creado y no lo pinta', async () => {
    let dropped: Attachment[] = [];
    const cleared: string[] = [];
    let chat = '123@s.whatsapp.net';
    const added = await attachPastedImage({
      chatJid: chat, batchId: null, currentChatJid: () => chat,
      paste: async () => {
        chat = '456@s.whatsapp.net';
        return { files: [photo({ batchId: 'nuevo', index: 0 })], rejected: [], selected: 1 };
      },
      clearBatch: async (batchId) => { cleared.push(batchId); },
      getDropped: () => dropped, setDropped: (files) => { dropped = files; },
      withoutSending: (files) => files, setError: () => {},
    });
    expect(added).toBe(false);
    expect(cleared).toEqual(['nuevo']);
    expect(dropped).toEqual([]);
  });

  test('sin imagen en el portapapeles no toca la bandeja ni deja aviso', async () => {
    let dropped: Attachment[] = [photo()];
    let error = 'anterior';
    const added = await attachPastedImage({
      chatJid: '123@s.whatsapp.net', batchId: 'b1', currentChatJid: () => '123@s.whatsapp.net',
      paste: async () => ({ files: dropped, rejected: [], selected: 0 }),
      clearBatch: async () => {}, getDropped: () => dropped,
      setDropped: (files) => { dropped = files; },
      withoutSending: (files) => files, setError: (message) => { error = message; },
    });
    expect(added).toBe(false);
    expect(dropped).toHaveLength(1);
    expect(error).toBe('');
  });
});

describe('cableado del compositor y del wrapper', () => {
  test('Composer usa los scripts nuevos de pegado y typing y queda bajo 500 líneas', () => {
    const composer = read('src/components/whatsapp/conversation/Composer.svelte');
    expect(composer).toContain("from '../../../scripts/composer-paste-runtime'");
    expect(composer).toContain("from '../../../scripts/composer-typing'");
    expect(composer).toContain('onpaste={handlePaste}');
    expect(composer).toContain('handleComposerPaste(event');
    expect(composer).not.toContain('let startTimer');
    expect(composer).not.toContain('function resetTimers');
    expect(composer.split('\n').length).toBeLessThan(500);
  });

  test('wrapper tipado y comando registrado', () => {
    const wa = read('src/lib/tauri/wa.ts');
    expect(wa).toContain('export const waPasteAttachment');
    expect(wa).toContain("'wa_paste_attachment'");
    expect(wa).toContain('chatJid, batchId');
    const lib = read('src-tauri/src/lib.rs');
    expect(lib).toContain('commands::wa_media::drop_files::wa_paste_attachment');
  });
});
