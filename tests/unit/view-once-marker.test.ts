import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import type { Message } from '../../src/types/wa';
import { copyTextFor } from '../../src/scripts/conversation-media';
import { messagePreview } from '../../src/scripts/conversation-logic';
import { canForward } from '../../src/scripts/forward-logic';
import { demoGroupMessages } from '../../src/scripts/demo-group';

const marker = demoGroupMessages().find((message) => message.view_once) as Message;

describe('marcador de ver una sola vez', () => {
  test('la demo trae un marcador sin texto ni adjunto', () => {
    expect(marker).toMatchObject({ kind: 'unsupported', media: null, text: null });
  });

  test('no se puede copiar ni reenviar', () => {
    expect(copyTextFor(marker)).toBe('');
    expect(canForward(marker)).toBe(false);
  });

  test('la vista previa dice lo mismo que el sidecar', () => {
    expect(messagePreview(marker)).toBe('Visualización única');
    expect(messagePreview({ ...marker, view_once: false })).toBe('Ábrelo en tu teléfono para verlo');
  });

  test('la burbuja explica que se abre en el teléfono', () => {
    const view = readFileSync(
      new URL('../../src/components/whatsapp/conversation/MessageMedia.svelte', import.meta.url), 'utf8');
    expect(view).toContain('message.view_once');
    expect(view).toContain('Mensaje para ver una sola vez. Ábrelo en tu teléfono.');
  });
});
