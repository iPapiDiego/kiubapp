import { describe, expect, test } from 'bun:test';
import {
  isAccountResetState,
  revokeObjectUrl,
  stepAccountTracker,
  type AccountTracker,
} from '../../src/scripts/account-reset';

const initial: AccountTracker = { state: null, history: null, historyFinished: false };

describe('reinicio de cuenta', () => {
  test('detecta solo logged_out y unpaired', () => {
    expect(isAccountResetState('logged_out')).toBe(true);
    expect(isAccountResetState('unpaired')).toBe(true);
    expect(isAccountResetState('connected')).toBe(false);
    expect(isAccountResetState('disconnected')).toBe(false);
    expect(isAccountResetState(undefined)).toBe(false);
  });

  test('reinicia una sola vez al entrar en logged_out o unpaired', () => {
    const down = stepAccountTracker({ ...initial, state: 'connected' }, { state: 'logged_out' });
    expect(down.reset).toBe(true);
    expect(down.reconnect).toBe(false);
    const repeat = stepAccountTracker(down.tracker, { state: 'logged_out' });
    expect(repeat.reset).toBe(false);
    const unpaired = stepAccountTracker(repeat.tracker, { state: 'unpaired' });
    expect(unpaired.reset).toBe(true);
    expect(unpaired.tracker.historyFinished).toBe(false);
  });

  test('recarga al reconectar y cuando termina la sincronización del historial', () => {
    let step = stepAccountTracker(
      { ...initial, state: 'unpaired' },
      { state: 'connected', history: 'missing' },
    );
    expect(step.reset).toBe(false);
    expect(step.reconnect).toBe(true);
    expect(step.historyDone).toBe(false);
    step = stepAccountTracker(step.tracker, { state: 'connected', history: 'partial' });
    expect(step.reconnect).toBe(false);
    expect(step.historyDone).toBe(false);
    step = stepAccountTracker(step.tracker, { state: 'connected', history: 'complete' });
    expect(step.historyDone).toBe(true);
    expect(stepAccountTracker(step.tracker, { state: 'connected', history: 'complete' }).historyDone)
      .toBe(false);
  });

  test('sync-progress al 100 completa sin duplicar con el evento de estado', () => {
    const connected: AccountTracker = { ...initial, state: 'connected' };
    const progress = stepAccountTracker(connected, { syncPercent: 100 });
    expect(progress.historyDone).toBe(true);
    const complete = stepAccountTracker(progress.tracker, {
      state: 'connected',
      history: 'complete',
    });
    expect(complete.historyDone).toBe(false);
    expect(stepAccountTracker(progress.tracker, { syncPercent: 100 }).historyDone).toBe(false);
    expect(stepAccountTracker(connected, { syncPercent: 40 }).historyDone).toBe(false);
  });

  test('reconectar con historial completo no duplica la recarga', () => {
    const step = stepAccountTracker(
      { ...initial, state: 'disconnected' },
      { state: 'connected', history: 'complete' },
    );
    expect(step.reconnect).toBe(true);
    expect(step.historyDone).toBe(false);
  });

  test('revoca solo URLs de objeto locales', () => {
    const revoked: string[] = [];
    const original = URL.revokeObjectURL;
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
    };
    try {
      revokeObjectUrl('blob:http://localhost/a');
      revokeObjectUrl('data:image/png;base64,AA');
      revokeObjectUrl('asset://localhost/a');
      revokeObjectUrl(null);
      expect(revoked).toEqual(['blob:http://localhost/a']);
    } finally {
      URL.revokeObjectURL = original;
    }
  });
});
