import { describe, expect, test } from 'bun:test';
import {
  HISTORY_BANNER_TEXT,
  HISTORY_RELINK_WARNING_TEXT,
  historyProgressFromStatus,
  shouldShowHistoryNotice,
} from '../../src/scripts/history-notice';
import { searchOlderHistory } from '../../src/scripts/history-search';

const base = {
  history: 'partial' as const, connected: true, loaded: true, syncPercent: null, dismissed: false,
};

describe('historial al vincular', () => {
  test('no ofrece volver a vincular mientras pueda seguir llegando', () => {
    expect(shouldShowHistoryNotice({ ...base, offer: false })).toBe(false);
    expect(shouldShowHistoryNotice({ ...base, offer: true })).toBe(true);
  });

  test('el estado del sidecar mantiene la carga tras reiniciar', () => {
    expect(historyProgressFromStatus({ history_waiting: true, history_chats: 365, history_percent: 40 }))
      .toEqual({ phase: 'syncing', percent: 40, chats: 365 });
    expect(historyProgressFromStatus({ history_waiting: false })).toBeNull();
    expect(historyProgressFromStatus({})).toBeNull();
  });

  test('el aviso ofrece primero «Buscar más» y advierte del borrado', () => {
    expect(HISTORY_BANNER_TEXT.indexOf('Buscar más'))
      .toBeLessThan(HISTORY_BANNER_TEXT.indexOf('volver a vincular'));
    expect(HISTORY_RELINK_WARNING_TEXT).toContain('borra lo guardado en este equipo');
  });

  test('«Buscar más» pide por orden y para sin conexión', async () => {
    const asked: string[] = [];
    const result = await searchOlderHistory(['a', 'b', 'c', 'd'], async (jid) => {
      asked.push(jid);
      if (jid === 'b') throw new Error('fallo');
      return { status: jid === 'c' ? 'offline' : 'ok', messages: jid === 'a' ? [1, 2] : [] };
    });
    expect(asked).toEqual(['a', 'b', 'c']);
    expect(result).toEqual({ found: 2, offline: true });
  });

  test('«Buscar más» se limita a 10 chats', async () => {
    let count = 0;
    await searchOlderHistory(Array.from({ length: 25 }, (_, i) => String(i)), async () => {
      count += 1;
      return { status: 'empty', messages: [] };
    });
    expect(count).toBe(10);
  });
});
