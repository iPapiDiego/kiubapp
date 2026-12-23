import { describe, expect, test } from 'bun:test';
import {
  STATUS_ITEM_MS,
  statusShouldAdvance,
  statusShouldMarkSeen,
  statusSlideDurationMs,
  statusTimerActive,
  type StatusTimerInput,
  type StatusViewerGate,
} from '../../src/scripts/status-logic';

const gate = (overrides: Partial<StatusViewerGate> = {}): StatusViewerGate => ({
  sectionVisible: true,
  windowVisible: true,
  windowFocused: true,
  appLocked: false,
  ...overrides,
});

const base: StatusTimerInput = {
  gate: gate(),
  paused: false,
  phase: 'ready',
  composerOpen: false,
  item: { kind: 'image' },
  videoDriven: false,
  videoDurationMs: 0,
};

describe('temporizador de Estados ligado a la carga y la duración', () => {
  test('no corre cargando, con error, en pausa, oculto ni con el compositor', () => {
    expect(statusTimerActive(base)).toBe(true);
    expect(statusTimerActive({ ...base, phase: 'loading' })).toBe(false);
    expect(statusTimerActive({ ...base, phase: 'error' })).toBe(false);
    expect(statusTimerActive({ ...base, paused: true })).toBe(false);
    expect(statusTimerActive({ ...base, composerOpen: true })).toBe(false);
    expect(statusTimerActive({ ...base, gate: gate({ sectionVisible: false }) })).toBe(false);
    expect(statusTimerActive({ ...base, gate: gate({ appLocked: true }) })).toBe(false);
  });

  test('el vídeo usa la duración real y espera a conocerla', () => {
    const video: StatusTimerInput = {
      ...base,
      item: { kind: 'video' },
      videoDriven: true,
      videoDurationMs: 0,
    };
    expect(statusTimerActive(video)).toBe(false);
    expect(statusTimerActive({ ...video, videoDurationMs: 12000 })).toBe(true);
    expect(statusSlideDurationMs(video)).toBe(0);
    expect(statusSlideDurationMs({ ...video, videoDurationMs: 12000 })).toBe(12000);
    expect(statusSlideDurationMs({ ...base, videoDriven: false })).toBe(STATUS_ITEM_MS);
    expect(statusSlideDurationMs({ item: { kind: 'text' }, videoDriven: false, videoDurationMs: 0 }))
      .toBe(STATUS_ITEM_MS);
    expect(statusSlideDurationMs({ item: { kind: 'video' }, videoDriven: false, videoDurationMs: 0 }))
      .toBe(STATUS_ITEM_MS);
  });

  test('avanza solo al alcanzar la duración y no con duración desconocida', () => {
    expect(statusShouldAdvance(4999, 5000)).toBe(false);
    expect(statusShouldAdvance(5000, 5000)).toBe(true);
    expect(statusShouldAdvance(100, 0)).toBe(false);
  });

  test('solo marca visto cuando el contenido está listo y a la vista', () => {
    expect(statusShouldMarkSeen(gate(), 'ready', false)).toBe(true);
    expect(statusShouldMarkSeen(gate(), 'loading', false)).toBe(false);
    expect(statusShouldMarkSeen(gate(), 'error', false)).toBe(false);
    expect(statusShouldMarkSeen(gate(), 'ready', true)).toBe(false);
    expect(statusShouldMarkSeen(gate({ appLocked: true }), 'ready', false)).toBe(false);
    expect(statusShouldMarkSeen(gate({ windowFocused: false }), 'ready', false)).toBe(false);
  });
});
