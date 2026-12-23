import { describe, expect, test } from 'bun:test';
import {
  canShowData,
  isLinkState,
  shellReady,
  showsConnectingNotice,
} from '../../src/scripts/data-state';
import { stepAccountTracker } from '../../src/scripts/account-reset';

const DATA_STATES = ['starting', 'connecting', 'disconnected', 'connected'] as const;
const LINK_STATES = ['unpaired', 'pairing', 'logged_out'] as const;

describe('datos visibles según el estado de WhatsApp', () => {
  test('muestra los datos locales en starting, connecting, disconnected y connected', () => {
    for (const state of DATA_STATES) {
      expect(canShowData(state)).toBe(true);
      expect(isLinkState(state)).toBe(false);
    }
  });

  test('solo unpaired, pairing y logged_out ocultan los datos y muestran la vinculación', () => {
    for (const state of LINK_STATES) {
      expect(canShowData(state)).toBe(false);
      expect(isLinkState(state)).toBe(true);
    }
    expect(isLinkState(null)).toBe(false);
    expect(canShowData(null)).toBe(true);
    expect(canShowData(undefined)).toBe(true);
  });

  test('aviso «Conectando…» solo con datos visibles y sin conexión', () => {
    expect(showsConnectingNotice('connected')).toBe(false);
    for (const state of ['starting', 'connecting', 'disconnected'] as const) {
      expect(showsConnectingNotice(state)).toBe(true);
    }
    for (const state of LINK_STATES) expect(showsConnectingNotice(state)).toBe(false);
  });

  test('el shell solo está listo desbloqueado y con datos visibles', () => {
    for (const state of DATA_STATES) expect(shellReady('false', state)).toBe(true);
    for (const state of LINK_STATES) expect(shellReady('false', state)).toBe(false);
    expect(shellReady('true', 'connected')).toBe(false);
    expect(shellReady(undefined, 'connected')).toBe(false);
    expect(shellReady('false', undefined)).toBe(true);
  });

  test('entrar en pairing también invalida la generación de la cuenta', () => {
    const start = { state: 'unpaired' as string | null, history: null, historyFinished: false };
    const previous = stepAccountTracker({ ...start, state: 'connected' }, { state: 'unpaired' });
    expect(previous.reset).toBe(true);
    const pairing = stepAccountTracker(
      { ...start, state: 'unpaired' },
      { state: 'pairing' },
    );
    expect(pairing.reset).toBe(true);
    expect(stepAccountTracker(pairing.tracker, { state: 'pairing' }).reset).toBe(false);
  });
});
