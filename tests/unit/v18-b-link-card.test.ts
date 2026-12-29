import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { compileComponent, settle, type Mounted } from '../fixtures/svelte-script-harness';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const STUB = `data:text/javascript,export const loadThumbnail = () => Promise.resolve(null);`;
interface Props {
  message: { id: string; chat_jid: string };
  link: { url: string; domain: string; title: string; description: string; has_thumb: boolean };
}
let mount: (value: Props) => Mounted<Props>;

beforeAll(async () => {
  mount = await compileComponent<Props>(
    'src/components/whatsapp/conversation/LinkCard.svelte', 'title',
    { '../../../scripts/conversation-media': STUB },
  );
});
afterAll(() => {});

function props(title: string, description: string, domain = 'example.com'): Props {
  return {
    message: { id: 'm1', chat_jid: '1@s.whatsapp.net' },
    link: { url: 'https://example.com/a', domain, title, description, has_thumb: false },
  };
}

describe('C8 · tarjeta de enlace', () => {
  test('título en ancho completo se normaliza a NFKC y conserva emoji y tildes', async () => {
    const card = mount(props('ＹｏｕＴｕｂｅ 🎉 Canción', 'Ａｖｉｓｏ ñandú 😀'));
    await settle();
    expect(card.read()).toBe('YouTube 🎉 Canción');
    card.stop();
  });

  test('el dominio no se normaliza ni se recorta', async () => {
    const card = mount(props('Título', '', 'ｅｘａｍｐｌｅ.com '));
    await settle();
    expect(card.read()).toBe('Título');
    card.stop();
  });

  test('tarjeta y burbuja no usan 320 px fijos y encajan al ancho del contenido', () => {
    const card = read('src/components/whatsapp/conversation/LinkCard.svelte');
    const bubble = read('src/components/whatsapp/conversation/MessageBubble.svelte');
    expect(card).not.toContain('w-[320px]');
    expect(card).toContain('max-w-[340px]');
    expect(card).toContain('w-full');
    expect(bubble).toContain('msg-with-link');
    expect(bubble).toContain('min(100%, 372px)');
    expect(bubble).toContain('min(100%, 364px)');
    expect(card).toContain('link.title');
    expect(card).toContain('link.description');
    expect(read('src/components/whatsapp/conversation/LinkCard.svelte')).toContain('link.domain');
  });
});
