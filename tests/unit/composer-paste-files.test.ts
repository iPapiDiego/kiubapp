import { describe, expect, test } from 'bun:test';
import {
  attachPastedImage, clipboardHasFiles, pasteDecision,
} from '../../src/scripts/composer-paste';
import type { Attachment } from '../../src/types/wa';

const clipboard = (values: Record<string, string>, types: string[] = []) => ({
  getData: (type: string) => values[type] ?? '',
  types,
});
const guard = (overrides = {}) => ({
  editing: false, voiceActive: false, readOnly: false, attachments: 0, max: 20, ...overrides,
});
const photo = (overrides: Partial<Attachment> = {}): Attachment => ({
  batchId: 'b1', index: 0, name: 'imagen-pegada.png', kind: 'image', size: 94,
  preview: { url: 'asset://x', mime: 'image/png' }, ...overrides,
});

describe('archivos copiados en Finder/Linux y rescate de texto (T3b)',
  () => {
    test('P2: types con Files manda sobre el texto; texto normal sigue ganando', () => {
      expect(clipboardHasFiles(clipboard({}, ['Files', 'text/plain']))).toBe(true);
      expect(clipboardHasFiles(clipboard({}, ['text/plain']))).toBe(false);
      expect(clipboardHasFiles(null)).toBe(false);
      expect(pasteDecision(
        clipboard({ 'text/plain': 'foto.png' }, ['Files', 'text/plain']),
        guard(),
      )).toBe('image');
      expect(pasteDecision(
        clipboard({ 'text/plain': 'hola' }, ['text/plain']),
        guard(),
      )).toBe('text');
      expect(pasteDecision(
        clipboard({ 'text/plain': 'hola' }, ['Files', 'text/plain']),
        guard({ editing: true }),
      )).toBe('ignored');
    });

    test('P2: si Rust no encontró imagen pero devolvió texto, se inserta sin tocar la bandeja', async () => {
      let dropped: Attachment[] = [photo()];
      const inserted: string[] = [];
      const errors: string[] = [];
      const added = await attachPastedImage({
        chatJid: '123@s.whatsapp.net', batchId: 'b1',
        currentChatJid: () => '123@s.whatsapp.net',
        paste: async () => ({
          files: [], rejected: [], selected: 0, text: 'texto rescatado con ñ',
        }),
        clearBatch: async () => {}, getDropped: () => dropped,
        setDropped: (files) => { dropped = files; },
        withoutSending: (files) => files,
        setError: (message) => errors.push(message),
        insertText: (text) => inserted.push(text),
      });
      expect(added).toBe(false);
      expect(inserted).toEqual(['texto rescatado con ñ']);
      expect(dropped).toHaveLength(1);
      expect(errors).toEqual(['']);
    });

    test('P4: si el lote cambió durante la lectura, un rechazo con files vacío no vacía la bandeja', async () => {
      const current = [photo({ batchId: 'b2', index: 0 }), photo({ batchId: 'b2', index: 1 })];
      let dropped = current;
      let error = '';
      const added = await attachPastedImage({
        chatJid: '123@s.whatsapp.net', batchId: 'b1',
        currentChatJid: () => '123@s.whatsapp.net',
        paste: async () => ({
          files: [], rejected: [{ code: 'media_unsupported_format' }], selected: 1,
        }),
        clearBatch: async () => {}, getDropped: () => dropped,
        setDropped: (files) => { dropped = files; },
        withoutSending: (files) => files,
        setError: (message) => { error = message; },
      });
      expect(added).toBe(false);
      expect(dropped).toBe(current);
      expect(dropped).toHaveLength(2);
      expect(error).toBe('No se pudo añadir el archivo: formato no admitido.');
    });

    test('rechazo con lote actual vacío sí muestra el aviso sin añadir nada', async () => {
      let dropped: Attachment[] = [];
      let error = '';
      const added = await attachPastedImage({
        chatJid: '123@s.whatsapp.net', batchId: null,
        currentChatJid: () => '123@s.whatsapp.net',
        paste: async () => ({
          files: [], rejected: [{ code: 'media_unsupported_format' }], selected: 1,
        }),
        clearBatch: async () => {}, getDropped: () => dropped,
        setDropped: (files) => { dropped = files; },
        withoutSending: (files) => files,
        setError: (message) => { error = message; },
      });
      expect(added).toBe(false);
      expect(dropped).toEqual([]);
      expect(error).toBe('No se pudo añadir el archivo: formato no admitido.');
    });
  });
