import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { applySyncProgressEvent, historyProgressFromStatus } from '../../src/scripts/history-notice';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('aviso de sincronización sin avance conocido', () => {
  test('sin avance de FULL no enseña número: barra indeterminada', () => {
    const banner = read('src/components/whatsapp/SyncBanner.svelte');
    expect(banner).toContain('const shown = $derived(value || undefined)');
    expect(banner).toContain('{#if shown}');
    expect(banner).toContain('animate-pulse motion-reduce:animate-none');
    expect(banner).toContain("{shown ? `${shown} % · ` : ''}{chatLabel}");
  });

  test('el avance de FULL sube desde desconocido y no retrocede', () => {
    let state = applySyncProgressEvent(
      { percent: null, phase: null, chats: 0, stalledDismissed: false },
      historyProgressFromStatus({ history_waiting: true, history_percent: 0 })!,
    );
    for (const percent of [0, 30, 0, 70]) {
      state = applySyncProgressEvent(state, { phase: 'syncing', percent });
    }
    expect(state.percent).toBe(70);
  });

  test('un estado completo o sin espera retira el aviso aunque el evento se perdiera', () => {
    const store = read('src/scripts/chats-store.svelte.ts');
    expect(historyProgressFromStatus({ history_waiting: false })).toBeNull();
    expect(store).toMatch(/historyOffer \|\| value === 'complete'\) \{\s+syncPercent = null;\s+syncPhase = null;/);
    // Al bloquear se vacía y al desbloquear se vuelve a preguntar el estado.
    expect(store).toMatch(/if \(locked\) \{\s+clearData\(\);/);
    expect(store).toMatch(/void refresh\(\);\s+loadHistoryStatus\(\);\s+\};/);
    expect(store).toMatch(/history = reported;\s+loadHistoryStatus\(\);/);
  });
});
