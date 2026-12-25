import { describe, expect, test } from 'bun:test';
import { createAudioPlayer } from '../../src/scripts/audio-player';
import type { Message } from '../../src/types/wa';

const sticker: Message = {
  id: 's1', chat_jid: '1@s.whatsapp.net', sender_jid: '1@s.whatsapp.net', sender_name: 'A', from_me: false,
  timestamp: 1, kind: 'sticker', text: null, caption: null,
  media: { mime: 'image/webp', size: 1, duration_s: 3, file_name: '', has_thumb: false, has_sound: true },
  quoted: null, reactions: [], status: null, edited: false, starred: false,
};
const source = (path: string) => Bun.file(new URL(`../../src/${path}`, import.meta.url)).text();

describe('sonido de un sticker', () => {
  test('suena a velocidad normal y sin pedir onda', async () => {
    let rate = 0;
    let computed = 0;
    const player = createAudioPlayer({
      open: async () => 'asset://s1',
      create: () => {
        const element = {
          src: '', currentTime: 0, duration: 3, playbackRate: 1, onended: null, onerror: null,
          play: async () => { rate = element.playbackRate; }, pause: () => {},
        };
        return element;
      },
      waveform: async () => { computed += 1; return null; },
      frame: () => 1,
      cancelFrame: () => {},
      hidden: () => false,
      storage: { getItem: () => '2', setItem: () => {} },
    });
    player.toggle(sticker);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(player.snapshot(sticker).playing).toBe(true);
    expect(rate).toBe(1);
    expect(computed).toBe(0);
  });

  test('el botón existe solo si el sticker trae sonido y está etiquetado', async () => {
    const view = await source('components/whatsapp/conversation/StickerMedia.svelte');
    expect(view).toContain('message.media?.has_sound');
    const button = await source('components/whatsapp/conversation/StickerSound.svelte');
    expect(button).toContain("'Reproducir sonido del sticker'");
    expect(button).toContain("'Detener sonido'");
    expect(button).toContain('audioPlayer.toggle(message)');
  });

  test('pide el audio al sidecar, no la imagen', async () => {
    expect(await source('lib/tauri/wa.ts')).toContain("invoke('wa_media_open', { chatJid, messageId, sound })");
    expect(await source('scripts/audio-player.ts')).toContain("message.kind === 'sticker'");
  });
});
