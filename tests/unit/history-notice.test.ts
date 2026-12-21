import { describe, expect, test } from 'bun:test';
import {
  HISTORY_DISMISSED_KEY,
  HISTORY_NOTICE_TEXT,
  normalizeHistoryStatus,
  readHistoryDismissed,
  shouldResetDismissalOnState,
  shouldShowHistoryNotice,
  writeHistoryDismissed,
  type NoticeStorage,
} from '../../src/scripts/history-notice';

function memoryStorage(): NoticeStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value); },
    removeItem: (key) => { values.delete(key); },
  };
}

const base = {
  history: 'partial' as const,
  connected: true,
  loaded: true,
  syncPercent: 100,
  dismissed: false,
};

describe('aviso de historial incompleto', () => {
  test('normaliza estados y valida el texto exacto', () => {
    expect(normalizeHistoryStatus('complete')).toBe('complete');
    expect(normalizeHistoryStatus('partial')).toBe('partial');
    expect(normalizeHistoryStatus('missing')).toBe('missing');
    expect(normalizeHistoryStatus('otro')).toBeNull();
    expect(normalizeHistoryStatus(undefined)).toBeNull();
    expect(HISTORY_NOTICE_TEXT).toBe(
      'Faltan chats anteriores. Vuelve a vincular este dispositivo para traer el historial completo.',
    );
  });

  test('solo se muestra si falta historial, ya cargó y no hay sync en curso', () => {
    expect(shouldShowHistoryNotice(base)).toBe(true);
    expect(shouldShowHistoryNotice({ ...base, history: 'missing', syncPercent: null })).toBe(true);
    expect(shouldShowHistoryNotice({ ...base, history: 'complete' })).toBe(false);
    expect(shouldShowHistoryNotice({ ...base, history: null })).toBe(false);
    expect(shouldShowHistoryNotice({ ...base, connected: false })).toBe(false);
    expect(shouldShowHistoryNotice({ ...base, loaded: false })).toBe(false);
    expect(shouldShowHistoryNotice({ ...base, dismissed: true })).toBe(false);
    expect(shouldShowHistoryNotice({ ...base, syncPercent: 40 })).toBe(false);
    expect(shouldShowHistoryNotice({ ...base, syncPercent: 0 })).toBe(false);
  });

  test('«Ahora no» persiste en localStorage y se limpia solo en un vínculo nuevo', () => {
    const storage = memoryStorage();
    expect(readHistoryDismissed(storage)).toBe(false);
    writeHistoryDismissed(true, storage);
    expect(storage.values.get(HISTORY_DISMISSED_KEY)).toBe('1');
    expect(readHistoryDismissed(storage)).toBe(true);
    expect(shouldResetDismissalOnState('unpaired')).toBe(true);
    expect(shouldResetDismissalOnState('pairing')).toBe(true);
    expect(shouldResetDismissalOnState('logged_out')).toBe(true);
    expect(shouldResetDismissalOnState('connecting')).toBe(false);
    expect(shouldResetDismissalOnState('disconnected')).toBe(false);
    expect(shouldResetDismissalOnState('connected')).toBe(false);
    writeHistoryDismissed(false, storage);
    expect(readHistoryDismissed(storage)).toBe(false);
  });

  test('tolera almacenamiento ausente o con errores', () => {
    const broken: NoticeStorage = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
    };
    expect(readHistoryDismissed(null)).toBe(false);
    expect(readHistoryDismissed(broken)).toBe(false);
    expect(() => writeHistoryDismissed(true, null)).not.toThrow();
    expect(() => writeHistoryDismissed(true, broken)).not.toThrow();
  });
});
