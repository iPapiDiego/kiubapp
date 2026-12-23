import { describe, expect, test } from 'bun:test';
import { upsertMessage } from '../../src/scripts/conversation-logic';
import { estimateMessageHeight } from '../../src/scripts/conversation-height';
import { demoConversation } from '../../src/scripts/conversation-demo';
import { safeHref } from '../../src/scripts/rich-text';

const demo = demoConversation({ jid: 'demo@s.whatsapp.net', name: 'Sofía', kind: 'direct' });
const message = demo.messages.find((item) => item.link)!;

describe('tarjeta de enlace', () => {
  test('la demo trae un ejemplo cuya URL está en el texto', () => {
    expect(message.text).toContain(message.link!.url);
    expect(safeHref(message.link!.url)).toBe(message.link!.url);
    expect(safeHref('javascript:alert(1)')).toBeNull();
  });

  test('el alto estimado cuenta la tarjeta y no depende de la imagen cargada', () => {
    for (const inlineMeta of [true, false]) {
      const plain = estimateMessageHeight({ ...message, link: null }, { inlineMeta });
      expect(estimateMessageHeight(message, { inlineMeta })).toBeGreaterThanOrEqual(plain + 80);
    }
  });

  test('una edición sin tarjeta la quita', () => {
    const { link: _link, ...edited } = message;
    const [next] = upsertMessage([message], { ...edited, edited: true });
    expect(next!.link).toBeUndefined();
  });
});
