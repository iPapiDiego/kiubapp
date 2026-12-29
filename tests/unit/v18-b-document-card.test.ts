import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  canOpenDocument,
  canRequestDocumentPreview,
  documentType,
  splitFileName,
} from '../../src/components/whatsapp/conversation/document-card';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const conversation = 'src/components/whatsapp/conversation';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const DOCM = 'application/vnd.ms-word.document.macroEnabled.12';
const XLSM = 'application/vnd.ms-excel.sheet.macroEnabled.12';
const PPTM = 'application/vnd.ms-powerpoint.presentation.macroEnabled.12';

describe('C4/C6 · tipo de documento por MIME y extensión genérica', () => {
  test('clasifica por MIME', () => {
    expect(documentType('application/pdf', 'x.bin').kind).toBe('pdf');
    expect(documentType(DOCX, 'x.bin').kind).toBe('word');
    expect(documentType('application/msword', 'x.bin').kind).toBe('word');
    expect(documentType('application/vnd.oasis.opendocument.text', 'x.bin').kind).toBe('word');
    expect(documentType(XLSX, 'x.bin').kind).toBe('excel');
    expect(documentType('application/vnd.ms-excel', 'x.bin').kind).toBe('excel');
    expect(documentType(PPTX, 'x.bin').kind).toBe('powerpoint');
    expect(documentType('application/vnd.ms-powerpoint', 'x.bin').kind).toBe('powerpoint');
    expect(documentType('text/plain; charset=utf-8', 'x.bin').kind).toBe('text');
    expect(documentType('text/csv', 'x.bin').kind).toBe('text');
    expect(documentType('application/json', 'x.bin').kind).toBe('text');
    expect(documentType('application/zip', 'x.docx').kind).toBe('compressed');
    expect(documentType('application/x-7z-compressed', 'x.bin').kind).toBe('compressed');
    expect(documentType('image/png', 'x.pdf').kind).toBe('other');
  });

  test('si el MIME es genérico usa la extensión; el MIME manda cuando existe', () => {
    expect(documentType('application/octet-stream', 'Informe.DOCX').kind).toBe('word');
    expect(documentType('binary/octet-stream', 'Hoja.XLSX').kind).toBe('excel');
    expect(documentType('', 'Dia.PPTX').kind).toBe('powerpoint');
    expect(documentType('application/unknown', 'scan.pdf').kind).toBe('pdf');
    expect(documentType('application/octet-stream', 'notas.md').kind).toBe('text');
    expect(documentType('application/octet-stream', 'copia.zip').kind).toBe('compressed');
    expect(documentType('application/octet-stream', 'raro.xyz').kind).toBe('other');
    expect(documentType('application/pdf', 'engano.docx').kind).toBe('pdf');
    expect(documentType(DOCX, 'engano.pdf').kind).toBe('word');
  });

  test('macro y formatos antiguos se clasifican pero no se abren', () => {
    for (const [mime, kind] of [
      [DOCM, 'word'], ['application/msword', 'word'],
      [XLSM, 'excel'], ['application/vnd.ms-excel', 'excel'],
      [PPTM, 'powerpoint'], ['application/vnd.ms-powerpoint', 'powerpoint'],
    ] as const) {
      expect(documentType(mime, 'x').kind).toBe(kind);
      expect(canOpenDocument(mime)).toBe(false);
    }
    for (const ext of ['docm', 'xlsm', 'pptm', 'doc', 'xls', 'ppt', 'zip']) {
      expect(canOpenDocument('application/octet-stream', `archivo.${ext}`)).toBe(false);
    }
  });

  test('abre docx, xlsx y pptx sin macros por MIME o por extensión genérica', () => {
    for (const mime of [DOCX, XLSX, PPTX]) expect(canOpenDocument(mime)).toBe(true);
    for (const ext of ['docx', 'xlsx', 'pptx', 'pdf', 'txt', 'md', 'csv', 'json']) {
      expect(canOpenDocument('application/octet-stream', `archivo.${ext}`)).toBe(true);
    }
    expect(canOpenDocument(DOCX, 'archivo.docm')).toBe(true);
    expect(canOpenDocument('text/plain; charset=utf-8')).toBe(true);
    expect(canOpenDocument('application/octet-stream')).toBe(false);
  });

  test('insignia con etiqueta y siglas por tipo', () => {
    expect(documentType('application/pdf', 'x').label).toBe('PDF');
    expect(documentType(DOCX, 'x').label).toBe('Word');
    expect(documentType(XLSX, 'x').label).toBe('Excel');
    expect(documentType(PPTX, 'x').label).toBe('PowerPoint');
    expect(documentType('text/plain', 'x').label).toBe('Texto');
    expect(documentType('application/zip', 'x').label).toBe('Comprimido');
    expect(documentType('image/png', 'x').label).toBe('Otro');
    expect(documentType(DOCX, 'x').initials).toBe('DOC');
    expect(documentType(XLSX, 'x').initials).toBe('XLS');
    expect(documentType(PPTX, 'x').initials).toBe('PPT');
    expect(documentType('application/zip', 'x').initials).toBe('ZIP');
  });

  test('la vista previa del sistema solo se pide en macOS nativa y nunca para ver una vez', () => {
    expect(canRequestDocumentPreview({ native: true, platform: 'macos', viewOnce: false })).toBe(true);
    expect(canRequestDocumentPreview({ native: true, platform: 'macos' })).toBe(true);
    expect(canRequestDocumentPreview({ native: true, platform: 'linux' })).toBe(false);
    expect(canRequestDocumentPreview({ native: false, platform: 'macos' })).toBe(false);
    expect(canRequestDocumentPreview({ native: true, platform: 'macos', viewOnce: true })).toBe(false);
  });

  test('la tarjeta usa insignia propia con SVG y nombre en dos líneas', () => {
    const badge = read(`${conversation}/DocumentBadge.svelte`);
    expect(badge).toContain('<svg');
    for (const kind of ['pdf', 'word', 'excel', 'powerpoint', 'text', 'compressed', 'other']) {
      expect(badge).toContain(`${kind}:`);
    }
    const card = read(`${conversation}/DocumentMedia.svelte`);
    expect(card).toContain('<DocumentBadge');
    expect(card).toContain('line-clamp-2');
    expect(card).toContain('Vista previa');
    expect(card).toContain('canRequestDocumentPreview');
    expect(splitFileName('copia.tar.gz')).toEqual(['copia.tar', '.gz']);
  });
});
