import { describe, expect, test } from 'bun:test';
import type { Message } from '../../src/types/wa';
import type { VoiceStatus } from '../../src/types/voice';
import { upsertMessage } from '../../src/scripts/conversation-logic';
import {
  applyVoiceStatus, createPendingVoiceMessage, detachVoiceToBackground, initialVoiceView,
  isVoiceSending, markVoiceFailed, reduceVoiceStatus, VOICE_SENDING_BUSY_TEXT,
  voiceStartDecision,
} from '../../src/scripts/voice-logic';

const status = (overrides: Partial<VoiceStatus>): VoiceStatus => ({
  state: 'recording',
  elapsed_ms: 0,
  level: 0,
  ...overrides,
});

const sendingView = () => reduceVoiceStatus(
  initialVoiceView(),
  status({ state: 'recording', elapsed_ms: 1200, level: 40 }),
);

const recordingView = () => reduceVoiceStatus(
  initialVoiceView(),
  status({ state: 'recording', elapsed_ms: 800, level: 30 }),
);

const pendingVoice = (clientId: string, chatJid: string): Message =>
  createPendingVoiceMessage({
    chatJid,
    clientId,
    timestamp: 1700000000,
    durationMs: 1500,
  });

describe('envío en segundo plano de notas de voz', () => {
  test('texto exacto de envío en curso', () => {
    expect(VOICE_SENDING_BUSY_TEXT).toBe(
      'Se está enviando otra nota de voz. Espera un momento.',
    );
  });

  test('separar un envío limpia la vista local y conserva el fondo', () => {
    const sending = reduceVoiceStatus(
      sendingView(),
      status({ state: 'sending', elapsed_ms: 1200, level: 0 }),
    );
    expect(isVoiceSending(sending, false)).toBe(true);
    const detached = detachVoiceToBackground(sending, false);
    expect(detached).not.toBeNull();
    expect(detached?.view).toEqual(initialVoiceView());
    expect(detached?.background).toBe(true);
    expect(detached?.busyNotice).toBe(false);

    const hiddenBackground = detachVoiceToBackground(initialVoiceView(), true);
    expect(hiddenBackground?.view).toEqual(initialVoiceView());
    expect(hiddenBackground?.background).toBe(true);
    expect(detachVoiceToBackground(initialVoiceView(), false)).toBeNull();
    expect(detachVoiceToBackground(recordingView(), false)).toBeNull();
  });

  test('no se inicia otra grabación mientras hay un envío en curso', () => {
    expect(voiceStartDecision(initialVoiceView(), false, false)).toBe('start');
    expect(voiceStartDecision(initialVoiceView(), true, false)).toBe('busy');
    expect(voiceStartDecision(initialVoiceView(), false, true)).toBe('ignore');
    expect(voiceStartDecision(recordingView(), false, false)).toBe('ignore');
    expect(voiceStartDecision(initialVoiceView(), true, true)).toBe('ignore');
  });

  test('los eventos sending ocultan la barra y idle vuelve a habilitar', () => {
    const hidden = applyVoiceStatus(
      initialVoiceView(),
      false,
      true,
      status({ state: 'sending', elapsed_ms: 2000, level: 0 }),
    );
    expect(hidden.view.phase).toBe('idle');
    expect(hidden.background).toBe(true);
    expect(hidden.busyNotice).toBe(true);
    expect(isVoiceSending(hidden.view, hidden.background)).toBe(true);

    const idle = applyVoiceStatus(
      hidden.view,
      hidden.background,
      hidden.busyNotice,
      status({ state: 'idle' }),
    );
    expect(idle.view.phase).toBe('idle');
    expect(idle.background).toBe(false);
    expect(idle.busyNotice).toBe(false);
    expect(voiceStartDecision(idle.view, idle.background, false)).toBe('start');
  });

  test('la barra local de envío sigue visible hasta idle/error', () => {
    const sending = reduceVoiceStatus(
      sendingView(),
      status({ state: 'sending', elapsed_ms: 1200, level: 0 }),
    );
    const stillSending = applyVoiceStatus(
      sending,
      false,
      false,
      status({ state: 'sending', elapsed_ms: 1200, level: 0 }),
    );
    expect(stillSending.view.phase).toBe('sending');
    expect(stillSending.background).toBe(false);

    const failed = applyVoiceStatus(
      sending,
      false,
      false,
      status({ state: 'idle', error: 'failed' }),
    );
    expect(failed.view.phase).toBe('idle');
    expect(failed.view.error).toBe('failed');
    expect(failed.background).toBe(false);
    expect(failed.busyNotice).toBe(false);

    const recovered = applyVoiceStatus(
      initialVoiceView(),
      true,
      false,
      status({ state: 'recording', elapsed_ms: 100, level: 10 }),
    );
    expect(recovered.view.phase).toBe('recording');
    expect(recovered.background).toBe(false);

    const invalid = applyVoiceStatus(
      initialVoiceView(),
      true,
      true,
      { state: 'bogus', elapsed_ms: 1, level: 1 } as unknown as VoiceStatus,
    );
    expect(invalid.view).toEqual(initialVoiceView());
    expect(invalid.background).toBe(true);
    expect(invalid.busyNotice).toBe(true);
  });
});

describe('nota pendiente cuando falla el envío', () => {
  const clientId = '550e8400-e29b-41d4-a716-446655440000';
  const target = 'target@s.whatsapp.net';
  const other = 'other@s.whatsapp.net';

  test('solo marca failed en su chat y nunca queda pendiente al volver', () => {
    const pending = pendingVoice(clientId, target);
    const otherMessage: Message = {
      ...pending,
      id: 'OTRO',
      chat_jid: other,
      kind: 'text',
      text: 'hola',
    };
    expect(markVoiceFailed([otherMessage], clientId, other, target)).toEqual([otherMessage]);
    expect(
      markVoiceFailed([otherMessage], clientId, other, target)[0]?.status,
    ).toBe('pending');

    const failed = markVoiceFailed([pending], clientId, target, target);
    expect(failed[0]?.status).toBe('failed');
    expect(failed[0]?.id).toBe(pending.id);
  });

  test('el upsert fallido del sidecar saca la nota de pending', () => {
    const pending = pendingVoice(clientId, target);
    const failedFromSidecar: Message = { ...pending, status: 'failed' };
    const updated = upsertMessage([pending], failedFromSidecar);
    expect(updated).toHaveLength(1);
    expect(updated[0]?.status).toBe('failed');
  });
});
