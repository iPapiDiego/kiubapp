import { describe, expect, test } from 'bun:test';
import {
  isSessionState,
  isSidecarUnavailable,
  QR_REFRESH_FALLBACK_MS,
  sessionStatusText,
} from '../../src/scripts/link-device-state';

describe('estado de conexión de la UI', () => {
  test('muestra Reconectando cuando connecting llega con reconnecting', () => {
    expect(sessionStatusText('connecting', true)).toBe('Reconectando…');
    expect(sessionStatusText('connecting', false)).toBe('Conectando…');
    expect(sessionStatusText('disconnected')).toBe('Reconectando…');
    expect(sessionStatusText('connected')).toBe('');
    expect(sessionStatusText('unpaired', true)).toBe('');
  });

  test('clasifica los estados de sesión y la espera del QR', () => {
    expect(isSessionState('connected')).toBe(true);
    expect(isSessionState('connecting')).toBe(true);
    expect(isSessionState('disconnected')).toBe(true);
    expect(isSessionState('pairing')).toBe(false);
    expect(isSessionState('logged_out')).toBe(false);
    expect(isSessionState(null)).toBe(false);
    expect(QR_REFRESH_FALLBACK_MS).toBe(30000);
  });
});

describe('error sidecar_unavailable', () => {
  test('reconoce cadena, Error y objetos serializados', () => {
    const unavailable = [
      'sidecar_unavailable',
      'Error interno: sidecar_unavailable',
      new Error('sidecar_unavailable'),
      { code: 'sidecar_unavailable' },
      { message: 'sidecar_unavailable' },
    ];
    for (const error of unavailable) expect(isSidecarUnavailable(error)).toBe(true);
    const other = ['Error interno', 'LockError', new Error('lock error'), {}, null, undefined, 1];
    for (const error of other) expect(isSidecarUnavailable(error)).toBe(false);
  });
});
