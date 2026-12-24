import { describe, expect, test } from 'bun:test';
import {
  barCount, nextVoice, playbackDuration, playedFraction, resampleLevels, seekKey, wavePath,
} from '../../src/scripts/audio-wave';
import type { Message } from '../../src/types/wa';

const voice = (id: string, extra: Partial<Message> = {}): Message => ({
  id, chat_jid: 'g@g.us', sender_jid: 'a@s.whatsapp.net', sender_name: 'A', from_me: false,
  timestamp: 1, kind: 'voice', text: null, caption: null,
  media: { mime: 'audio/ogg', size: 1, duration_s: 5, file_name: '', has_thumb: false },
  quoted: null, reactions: [], status: null, edited: false, starred: false, ...extra,
});

describe('onda de audio', () => {
  test('las barras siguen el ancho sin pasar de 40', () => {
    expect(barCount(158)).toBe(40);
    expect(barCount(900)).toBe(40);
    expect(barCount(98)).toBe(25);
    expect(barCount(10)).toBe(12);
  });

  test('reparte 64 niveles conservando los picos y admite menos', () => {
    const levels = Array.from({ length: 64 }, (_, i) => (i === 63 ? 90 : 10));
    expect(resampleLevels(levels, 40)).toHaveLength(40);
    expect(resampleLevels(levels, 40)[39]).toBe(90);
    expect(resampleLevels([5, 500], 4)).toEqual([5, 5, 100, 100]);
    expect(resampleLevels(undefined, 3)).toEqual([0, 0, 0]);
    expect(wavePath([0, 50]).match(/M/g)).toHaveLength(2);
  });

  test('la duración estimada por WebKit no sustituye a la del mensaje si discrepa', () => {
    expect(playbackDuration(5, 5.3)).toBe(5.3);
    expect(playbackDuration(16, 40)).toBe(16);
    expect(playbackDuration(0, Number.NaN)).toBe(1);
    expect(playedFraction(20, 16)).toBe(1);
  });

  test('el teclado salta y se queda dentro del audio', () => {
    expect(seekKey('ArrowRight', 2, 5)).toBe(3);
    expect(seekKey('ArrowLeft', 2, 120)).toBe(0);
    expect(seekKey('End', 0, 5)).toBe(5);
    expect(seekKey('a', 0, 5)).toBeNull();
  });

  test('solo sigue la nota de voz pegada y de la misma persona y chat', () => {
    const first = voice('1');
    expect(nextVoice([first, voice('2')], first)?.id).toBe('2');
    expect(nextVoice([first, voice('2', { kind: 'text' }), voice('3')], first)).toBeNull();
    expect(nextVoice([first, voice('2', { sender_jid: 'b@s.whatsapp.net' })], first)).toBeNull();
    expect(nextVoice([first, voice('2', { from_me: true })], first)).toBeNull();
    expect(nextVoice([first, voice('2', { chat_jid: 'x@g.us' })], first)).toBeNull();
    expect(nextVoice([first, voice('2', { media: null })], first)).toBeNull();
    const audio = voice('1', { kind: 'audio' });
    expect(nextVoice([audio, voice('2')], audio)).toBeNull();
  });
});
