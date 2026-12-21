import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import type { VoiceStatus } from '../../src/types/voice';
import {
  beginVoiceStart,
  canPauseVoice,
  canResumeVoice,
  canSendVoice,
  canStartVoice,
  clampVoiceLevel,
  createPendingVoiceMessage,
  demoVoiceLevel,
  formatVoiceTime,
  initialVoiceView,
  isVoiceError,
  isVoiceState,
  pushVoiceLevel,
  reduceVoiceStatus,
  VOICE_MAX_MS,
  VOICE_WAVE_BARS,
  voiceErrorText,
  voiceStatusAnnouncement,
  waveHeights,
} from '../../src/scripts/voice-logic';

const status = (overrides: Partial<VoiceStatus>): VoiceStatus => ({
  state: 'recording',
  elapsed_ms: 0,
  level: 0,
  ...overrides,
});

const reply: Message = {
  id: 'q',
  chat_jid: 'chat@s.whatsapp.net',
  sender_jid: 'peer@s.whatsapp.net',
  sender_name: 'Sofía',
  from_me: false,
  timestamp: 1,
  kind: 'text',
  text: 'Texto original',
  caption: null,
  media: null,
  quoted: null,
  reactions: [],
  status: null,
  edited: false,
  starred: false,
};

describe('formato, onda y niveles de voz', () => {
  test('duración en m:ss', () => {
    expect(formatVoiceTime(0)).toBe('0:00');
    expect(formatVoiceTime(999)).toBe('0:00');
    expect(formatVoiceTime(1000)).toBe('0:01');
    expect(formatVoiceTime(65_000)).toBe('1:05');
    expect(formatVoiceTime(900_000)).toBe('15:00');
    expect(formatVoiceTime(-50)).toBe('0:00');
    expect(formatVoiceTime(Number.NaN)).toBe('0:00');
  });

  test('niveles acotados y sólo los últimos para la onda', () => {
    expect(clampVoiceLevel(150)).toBe(100);
    expect(clampVoiceLevel(-4)).toBe(0);
    expect(clampVoiceLevel(Number.NaN)).toBe(0);
    expect(clampVoiceLevel(42.6)).toBe(43);
    expect(pushVoiceLevel([], 40)).toEqual([40]);
    expect(pushVoiceLevel([1, 2, 3], 90, 3)).toEqual([2, 3, 90]);
    expect(pushVoiceLevel([10, 20], 500)).toEqual([10, 20, 100]);
  });

  test('alturas de onda alineadas a la derecha y acotadas', () => {
    const heights = waveHeights([50, 100]);
    expect(heights).toHaveLength(VOICE_WAVE_BARS);
    expect(heights.slice(0, VOICE_WAVE_BARS - 2)).toEqual(
      new Array(VOICE_WAVE_BARS - 2).fill(2),
    );
    expect(heights.at(-2)).toBe(11);
    expect(heights.at(-1)).toBe(22);
    expect(waveHeights([100], 3, 20)).toEqual([2, 2, 20]);
  });

  test('nivel demo determinista dentro de 0–100', () => {
    const samples = Array.from({ length: 30 }, (_, index) => demoVoiceLevel(index + 1));
    expect(samples.every((value) => value >= 0 && value <= 100)).toBe(true);
    expect(new Set(samples).size).toBeGreaterThan(3);
    expect(demoVoiceLevel(7)).toBe(demoVoiceLevel(7));
    expect(demoVoiceLevel(Number.NaN)).toBe(demoVoiceLevel(0));
  });
});

describe('máquina de estados de la grabación', () => {
  test('idle → starting → recording → paused → sending → idle', () => {
    let view = initialVoiceView();
    expect(view.phase).toBe('idle');
    expect(canStartVoice(view)).toBe(true);
    expect(canSendVoice(view)).toBe(false);

    view = beginVoiceStart();
    expect(view.phase).toBe('starting');
    expect(view.error).toBeNull();
    expect(canStartVoice(view)).toBe(false);
    expect(canSendVoice(view)).toBe(false);

    view = reduceVoiceStatus(view, status({ state: 'recording', elapsed_ms: 1200, level: 55 }));
    expect(view.phase).toBe('recording');
    expect(view.elapsedMs).toBe(1200);
    expect(view.levels).toEqual([55]);
    expect(canPauseVoice(view)).toBe(true);
    expect(canSendVoice(view)).toBe(true);

    view = reduceVoiceStatus(view, status({ state: 'recording', elapsed_ms: 2100, level: 70 }));
    expect(view.levels).toEqual([55, 70]);

    view = reduceVoiceStatus(view, status({ state: 'paused', elapsed_ms: 2100, level: 0 }));
    expect(view.phase).toBe('paused');
    expect(view.levels).toEqual([55, 70]);
    expect(view.error).toBeNull();
    expect(view.limited).toBe(false);
    expect(canPauseVoice(view)).toBe(false);
    expect(canResumeVoice(view)).toBe(true);
    expect(canSendVoice(view)).toBe(true);

    view = reduceVoiceStatus(view, status({ state: 'recording', elapsed_ms: 2200, level: 80 }));
    expect(view.phase).toBe('recording');
    expect(view.levels).toEqual([55, 70, 80]);

    view = reduceVoiceStatus(view, status({ state: 'sending', elapsed_ms: 2200, level: 0 }));
    expect(view.phase).toBe('sending');
    expect(view.elapsedMs).toBe(2200);
    expect(canSendVoice(view)).toBe(false);
    expect(canStartVoice(view)).toBe(false);

    view = reduceVoiceStatus(view, status({ state: 'idle' }));
    expect(view.phase).toBe('idle');
    expect(view.elapsedMs).toBe(0);
    expect(view.levels).toEqual([]);
    expect(view.error).toBeNull();
    expect(view.limited).toBe(false);
  });

  test('límite de 15 minutos pausa con error y permite enviar o descartar', () => {
    let view = reduceVoiceStatus(
      initialVoiceView(),
      status({ state: 'recording', elapsed_ms: 1000, level: 30 }),
    );
    view = reduceVoiceStatus(view, status({
      state: 'paused', elapsed_ms: VOICE_MAX_MS, level: 0, error: 'limit',
    }));
    expect(view.phase).toBe('paused');
    expect(view.limited).toBe(true);
    expect(view.error).toBe('limit');
    expect(formatVoiceTime(view.elapsedMs)).toBe('15:00');
    expect(canResumeVoice(view)).toBe(false);
    expect(canSendVoice(view)).toBe(true);
    expect(canStartVoice(view)).toBe(false);
    expect(voiceErrorText(view.error, 'macos')).toBe(
      'Llegaste a 15 minutos: envía o descarta la nota',
    );
  });

  test('duración acotada, errores de entrada y estados inválidos', () => {
    const capped = reduceVoiceStatus(
      initialVoiceView(),
      status({ state: 'recording', elapsed_ms: 1_200_000, level: 900 }),
    );
    expect(capped.elapsedMs).toBe(VOICE_MAX_MS);
    expect(capped.levels).toEqual([100]);

    const denied = reduceVoiceStatus(
      initialVoiceView(),
      status({ state: 'idle', error: 'mic_denied' }),
    );
    expect(denied.phase).toBe('idle');
    expect(denied.error).toBe('mic_denied');
    expect(denied.elapsedMs).toBe(0);
    expect(canStartVoice(denied)).toBe(true);

    const failed = reduceVoiceStatus(
      denied,
      status({ state: 'idle', error: 'failed' }),
    );
    expect(failed.error).toBe('failed');
    const cleared = reduceVoiceStatus(failed, status({ state: 'idle' }));
    expect(cleared.error).toBeNull();

    const unknown = { state: 'bogus', elapsed_ms: 5, level: 1 } as unknown as VoiceStatus;
    expect(reduceVoiceStatus(capped, unknown)).toBe(capped);
    expect(isVoiceState('paused')).toBe(true);
    expect(isVoiceState('bogus')).toBe(false);
    expect(isVoiceError('mic_missing')).toBe(true);
    expect(isVoiceError('otro')).toBe(false);
  });

  test('aria-live sólo cambia con el estado, no con cada segundo', () => {
    let view = reduceVoiceStatus(
      initialVoiceView(),
      status({ state: 'recording', elapsed_ms: 1000, level: 20 }),
    );
    const first = voiceStatusAnnouncement(view);
    expect(first).toBe('Grabando nota de voz');
    view = reduceVoiceStatus(view, status({ state: 'recording', elapsed_ms: 2000, level: 60 }));
    expect(voiceStatusAnnouncement(view)).toBe(first);
    view = reduceVoiceStatus(view, status({ state: 'paused', elapsed_ms: 2000, level: 0 }));
    expect(voiceStatusAnnouncement(view)).toBe('Grabación pausada');
    view = reduceVoiceStatus(view, status({
      state: 'paused', elapsed_ms: VOICE_MAX_MS, level: 0, error: 'limit',
    }));
    expect(voiceStatusAnnouncement(view)).toBe('Llegaste a 15 minutos: envía o descarta la nota');
    view = reduceVoiceStatus(view, status({ state: 'sending', elapsed_ms: VOICE_MAX_MS, level: 0 }));
    expect(voiceStatusAnnouncement(view)).toBe('Enviando nota de voz');
    expect(voiceStatusAnnouncement(initialVoiceView())).toBe('');
    expect(voiceStatusAnnouncement(beginVoiceStart())).toBe('');
  });
});

describe('mensajes de error y nota pendiente', () => {
  test('textos claros en español por plataforma', () => {
    expect(voiceErrorText('mic_denied', 'macos')).toBe(
      'Permite el micrófono en Ajustes del Sistema > Privacidad y seguridad > Micrófono',
    );
    const linux = voiceErrorText('mic_denied', 'linux');
    expect(linux.length).toBeGreaterThan(0);
    expect(linux).not.toBe(voiceErrorText('mic_denied', 'macos'));
    expect(voiceErrorText('mic_missing', 'macos')).toContain('micrófono');
    expect(voiceErrorText('limit', 'linux')).toBe('Llegaste a 15 minutos: envía o descarta la nota');
    expect(voiceErrorText('failed', 'macos')).toContain('nota de voz');
    expect(voiceErrorText(null, 'macos')).toBe('');
    expect(voiceErrorText(undefined, 'linux')).toBe('');
  });

  test('crea burbuja pending voice con cita y duración', () => {
    const clientId = '550e8400-e29b-41d4-a716-446655440000';
    const pending = createPendingVoiceMessage({
      chatJid: 'chat@s.whatsapp.net',
      clientId,
      timestamp: 1700000000,
      durationMs: 1600,
      replyTo: reply,
    });
    expect(pending.id).toBe('550E8400E29B41D4A716446655440000');
    expect(pending.kind).toBe('voice');
    expect(pending.status).toBe('pending');
    expect(pending.from_me).toBe(true);
    expect(pending.text).toBeNull();
    expect(pending.media).toEqual({
      mime: 'audio/ogg; codecs=opus',
      size: 0,
      duration_s: 2,
      file_name: '',
      has_thumb: false,
    });
    expect(pending.quoted).toEqual({
      id: 'q',
      sender_name: 'Sofía',
      preview: 'Texto original',
    });

    const withoutReply = createPendingVoiceMessage({
      chatJid: 'chat@s.whatsapp.net',
      clientId,
      timestamp: 1700000000,
      durationMs: 0,
    });
    expect(withoutReply.quoted).toBeNull();
    expect(withoutReply.media?.duration_s).toBe(1);

    const mine = createPendingVoiceMessage({
      chatJid: 'chat@s.whatsapp.net',
      clientId,
      timestamp: 1700000000,
      durationMs: 500,
      replyTo: { ...reply, from_me: true },
    });
    expect(mine.quoted?.sender_name).toBe('Tú');
    expect(mine.media?.duration_s).toBe(1);
  });
});
