import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import {
  OPENABLE_DOCUMENT_MIMES, canOpenDocument, splitFileName,
} from '../../src/components/whatsapp/conversation/document-card';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const conversation = 'src/components/whatsapp/conversation';

describe('icono de las tarjetas', () => {
  test('ningún tema pinta el círculo del icono del mismo color que el icono', () => {
    const themes = readdirSync(new URL('../../src/styles/themes/', import.meta.url));
    const offenders = themes.filter((theme) =>
      /\.glass-tint\s*>\s*span:first-child\s*\{[^}]*background/.test(read(`src/styles/themes/${theme}`)));
    expect(offenders).toEqual([]);
  });
});

describe('abrir documentos', () => {
  test('solo ofrece «Abrir» para los tipos que Rust sabe abrir', () => {
    for (const mime of ['application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json']) {
      expect(canOpenDocument(mime)).toBe(true);
    }
    expect(canOpenDocument('text/plain; charset=utf-8')).toBe(true);
    for (const mime of ['text/html', 'application/zip', 'application/x-sh', 'application/octet-stream', '']) {
      expect(canOpenDocument(mime)).toBe(false);
    }
    expect(canOpenDocument(undefined)).toBe(false);
  });

  test('la lista coincide con la de Rust', () => {
    const rust = read('src-tauri/src/commands/wa_media.rs');
    const body = rust.match(/fn open_extension[\s\S]*?\n\}/)?.[0] ?? '';
    const mimes = [...body.matchAll(/"([a-z]+\/[a-z]+)"/g)].map((match) => match[1]);
    expect(mimes.sort()).toEqual([...OPENABLE_DOCUMENT_MIMES].sort());
  });

  test('la tarjeta condiciona «Abrir» y distingue el error de guardar', () => {
    const card = read(`${conversation}/DocumentMedia.svelte`);
    expect(card).toContain('{#if openable}');
    expect(card).toContain('No se pudo guardar el documento');
  });
});

describe('nombre del documento', () => {
  test('separa la extensión para que no la corte el truncado', () => {
    expect(splitFileName('informe-errores-estrela.md')).toEqual(['informe-errores-estrela', '.md']);
    expect(splitFileName('copia.tar.gz')).toEqual(['copia.tar', '.gz']);
    expect(splitFileName('LEEME')).toEqual(['LEEME', '']);
    expect(splitFileName('.env')).toEqual(['.env', '']);
    expect(splitFileName('nota. con un final muy largo')).toEqual(['nota. con un final muy largo', '']);
  });
});
