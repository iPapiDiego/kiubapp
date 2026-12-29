import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('C4/C5 · comandos tipados de vista previa de documento', () => {
  test('wrapper tipado y tipo compartido', () => {
    const wa = read('src/lib/tauri/wa.ts');
    const types = read('src/types/wa.ts');
    expect(wa).toContain("invoke('wa_document_preview'");
    expect(wa).toContain('waDocumentPreview');
    expect(types).toContain('DocumentPreviewResult');
  });

  test('el comando Rust exige shell desbloqueada, chat e id, y no acepta rutas', () => {
    const rust = read('src-tauri/src/commands/wa_media.rs');
    const fn = rust.match(/pub async fn wa_document_preview[\s\S]*?\n\}/)?.[0] ?? '';
    expect(fn).toContain('authorize(&window, &app)');
    expect(fn).toContain('validate_target');
    expect(fn).toContain('chat_jid');
    expect(fn).toContain('message_id');
    expect(fn).not.toContain('path');
    expect(rust).toContain('AppError::Unsupported');
  });
});
