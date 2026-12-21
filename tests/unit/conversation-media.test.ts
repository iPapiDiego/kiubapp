import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import {
  PHOTO_GROUP_MAX,
  PLAYBACK_SPEEDS,
  PlaybackCoordinator,
  copyTextFor,
  createPendingMediaMessage,
  downloadPercent,
  formatFileSize,
  groupPhotoRuns,
  mediaUnavailable,
  nextSpeed,
  progressFromEvent,
  speedLabel,
} from '../../src/scripts/conversation-media';

function mediaMessage(
  id: string,
  kind: Message['kind'],
  overrides: Partial<Message> = {},
): Message {
  return {
    id,
    chat_jid: 'chat@s.whatsapp.net',
    sender_jid: 'peer@s.whatsapp.net',
    sender_name: 'Sofía',
    from_me: false,
    timestamp: 100,
    kind,
    text: null,
    caption: null,
    media: { mime: 'image/jpeg', size: 120_000, duration_s: 0, file_name: 'foto.jpg', has_thumb: true },
    quoted: null,
    reactions: [],
    status: null,
    edited: false,
    starred: false,
    ...overrides,
  };
}

describe('rejilla de fotos seguidas', () => {
  test('agrupa imágenes consecutivas del mismo lado y separa por texto o dirección', () => {
    const runs = groupPhotoRuns([
      mediaMessage('a', 'image'),
      mediaMessage('b', 'image'),
      mediaMessage('c', 'text', { text: 'hola' }),
      mediaMessage('d', 'image', { from_me: true }),
      mediaMessage('e', 'image'),
      mediaMessage('f', 'image', { from_me: true }),
      mediaMessage('g', 'image', { from_me: true }),
    ]);
    expect(runs.map((run) => run.map((item) => item.id))).toEqual([
      ['a', 'b'],
      ['c'],
      ['d'],
      ['e'],
      ['f', 'g'],
    ]);
  });

  test('no agrupa fotos sin descriptor y respeta el máximo', () => {
    const noMedia = mediaMessage('x', 'image', { media: null });
    const many = Array.from({ length: PHOTO_GROUP_MAX + 2 }, (_, i) =>
      mediaMessage(`p${i}`, 'image'),
    );
    const runs = groupPhotoRuns([noMedia, ...many]);
    expect(runs[0]?.map((item) => item.id)).toEqual(['x']);
    expect(runs[1]).toHaveLength(PHOTO_GROUP_MAX);
    expect(runs[2]).toHaveLength(2);
  });
});

describe('progreso de descarga y tamaños', () => {
  test('calcula porcentajes acotados y tolera totales inválidos', () => {
    expect(downloadPercent(50, 100)).toBe(50);
    expect(downloadPercent(150, 100)).toBe(100);
    expect(downloadPercent(-1, 100)).toBe(0);
    expect(downloadPercent(10, 0)).toBe(0);
    expect(downloadPercent(Number.NaN, 10)).toBe(0);
    expect(progressFromEvent(25, 200)).toEqual({ received: 25, total: 200, percent: 13 });
    expect(progressFromEvent(-5, 0)).toEqual({ received: 0, total: 0, percent: 0 });
    expect(formatFileSize(900)).toBe('900 B');
    expect(formatFileSize(148_000)).toBe('145 KB');
    expect(formatFileSize(2_400_000)).toBe('2,3 MB');
    expect(formatFileSize(-1)).toBe('');
  });
});

describe('velocidades y reproductor único', () => {
  test('cicla 1x → 1,5x → 2x → 1x y formatea la etiqueta', () => {
    expect([...PLAYBACK_SPEEDS]).toEqual([1, 1.5, 2]);
    expect(nextSpeed(1)).toBe(1.5);
    expect(nextSpeed(1.5)).toBe(2);
    expect(nextSpeed(2)).toBe(1);
    expect(nextSpeed(99)).toBe(1);
    expect(speedLabel(1)).toBe('1x');
    expect(speedLabel(1.5)).toBe('1,5x');
    expect(speedLabel(2)).toBe('2x');
  });

  test('activar otro audio detiene el anterior y liberar limpia el activo', () => {
    const coordinator = new PlaybackCoordinator();
    let stopped = '';
    coordinator.register('a', () => { stopped += 'a'; });
    coordinator.register('b', () => { stopped += 'b'; });
    coordinator.activate('a');
    expect(coordinator.current()).toBe('a');
    coordinator.activate('b');
    expect(stopped).toBe('a');
    expect(coordinator.current()).toBe('b');
    coordinator.activate('b');
    expect(stopped).toBe('a');
    coordinator.release('b');
    expect(coordinator.current()).toBeNull();
  });
});

describe('descriptores multimedia', () => {
  test('detecta archivos sin descriptor y arma mensajes pendientes', () => {
    expect(mediaUnavailable(mediaMessage('a', 'image', { media: null }))).toBe(true);
    expect(mediaUnavailable(mediaMessage('a', 'image'))).toBe(false);
    expect(mediaUnavailable(mediaMessage('a', 'text', { text: 'hola', media: null }))).toBe(false);
    const pending = createPendingMediaMessage({
      chatJid: 'chat@s.whatsapp.net',
      kind: 'document',
      caption: 'Itinerario',
      replyTo: mediaMessage('prev', 'text', { text: 'Mándame el PDF' }),
      clientId: '550e8400-e29b-41d4-a716-446655440000',
      timestamp: 200,
    });
    expect(pending.id).toBe('550E8400E29B41D4A716446655440000');
    expect(pending.status).toBe('pending');
    expect(pending.kind).toBe('document');
    expect(pending.caption).toBe('Itinerario');
    expect(pending.quoted?.preview).toBe('Mándame el PDF');
    expect(pending.media?.file_name).toBe('documento.pdf');
    expect(copyTextFor(pending)).toBe('Itinerario');
    expect(copyTextFor(mediaMessage('d', 'deleted'))).toBe('');
  });
});
