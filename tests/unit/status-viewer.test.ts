import { describe, expect, test } from 'bun:test';
import {
  statusViewerCanRun,
  statusViewerPaused,
  type StatusViewerGate,
} from '../../src/scripts/status-logic';

const gate = (overrides: Partial<StatusViewerGate> = {}): StatusViewerGate => ({
  sectionVisible: true,
  windowVisible: true,
  windowFocused: true,
  appLocked: false,
  ...overrides,
});

describe('visor de Estados', () => {
  test('solo corre con sección visible, ventana visible y enfocada y app desbloqueada', () => {
    expect(statusViewerCanRun(gate())).toBe(true);
    expect(statusViewerCanRun(gate({ sectionVisible: false }))).toBe(false);
    expect(statusViewerCanRun(gate({ windowVisible: false }))).toBe(false);
    expect(statusViewerCanRun(gate({ windowFocused: false }))).toBe(false);
    expect(statusViewerCanRun(gate({ appLocked: true }))).toBe(false);
  });

  test('perder la condición pausa y volver no reanuda hasta que el usuario actúe', () => {
    expect(statusViewerPaused(false, gate())).toBe(false);
    expect(statusViewerPaused(true, gate())).toBe(true);
    const pausedAfterBlur = statusViewerPaused(false, gate({ windowFocused: false }));
    expect(pausedAfterBlur).toBe(true);
    expect(statusViewerPaused(pausedAfterBlur, gate())).toBe(true);
    expect(statusViewerPaused(false, gate({ appLocked: true }))).toBe(true);
    expect(statusViewerPaused(false, gate({ sectionVisible: false }))).toBe(true);
  });
});
