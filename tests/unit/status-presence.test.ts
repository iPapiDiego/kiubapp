import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WaStatusGroup } from '../../src/types/wa';
import {
  STATUS_TTL_SECONDS,
  expireStatusGroups,
  markStatusGroupViewed,
  nextStatusExpiryMs,
  statusActionLabel,
  statusRingClass,
  statusToneFor,
} from '../../src/scripts/status-presence-logic';

const read = (path: string): string => readFileSync(join(import.meta.dir, '../..', path), 'utf8');

const item = (id: string, timestamp: number, viewed = false) => ({
  id,
  kind: 'text' as const,
  text: 'hola',
  background: '#006033',
  timestamp,
  viewed,
});
const group = (jid: string, items = [item(`${jid}-1`, 1000)]): WaStatusGroup => ({
  jid,
  name: jid,
  items,
});

describe('anillo de estado en la foto', () => {
  test('acento si hay algo nuevo, gris si está todo visto y nada si no hay estado', () => {
    const groups = [
      group('a', [item('a1', 1000, true), item('a2', 1100, false)]),
      group('b', [item('b1', 1000, true)]),
    ];
    expect(statusToneFor(groups, 'a')).toBe('unseen');
    expect(statusToneFor(groups, 'b')).toBe('seen');
    expect(statusToneFor(groups, 'c')).toBeNull();
    expect(statusToneFor(groups, 'a')).not.toBe('seen');
  });

  test('las clases del anillo distinguen acento, gris y ausencia', () => {
    expect(statusRingClass('unseen')).toContain('ring-whatsapp-accent');
    expect(statusRingClass('seen')).toContain('ring-neutral-500');
    expect(statusRingClass('seen')).not.toContain('ring-whatsapp-accent');
    expect(statusRingClass(null)).toBe('');
  });

  test('el nombre accesible de la foto es distinto del de la fila', () => {
    const unseen = statusActionLabel('Sofía Martínez', 'unseen');
    const seen = statusActionLabel('Sofía Martínez', 'seen');
    expect(unseen).toBe('Ver estado de Sofía Martínez, nuevo');
    expect(seen).toBe('Ver estado de Sofía Martínez, visto');
    expect(unseen).not.toBe(seen);
    expect(statusActionLabel('Sofía Martínez', null)).toBe('Abrir chat con Sofía Martínez');
  });

  test('marcar visto en local cambia el anillo sin repetir trabajo', () => {
    const initial = [group('a', [item('a1', 1000), item('a2', 1000)])];
    const once = markStatusGroupViewed(initial, 'a', 'a1');
    expect(once).not.toBe(initial);
    expect(statusToneFor(once, 'a')).toBe('unseen');
    const twice = markStatusGroupViewed(once, 'a', 'a1');
    expect(twice).toBe(once);
    const done = markStatusGroupViewed(once, 'a', 'a2');
    expect(statusToneFor(done, 'a')).toBe('seen');
    expect(markStatusGroupViewed(done, 'otro', 'a1')).toBe(done);
  });
});

describe('caducidad sin sondeo', () => {
  test('quita los estados y grupos que caducan y conserva la referencia si nada cambió', () => {
    const ttl = STATUS_TTL_SECONDS;
    const groups = [
      group('a', [item('a1', 1000)]),
      group('b', [item('b1', 1000), item('b2', 1000 + ttl)]),
    ];
    expect(expireStatusGroups(groups, 1000 + ttl - 1)).toBe(groups);
    const next = expireStatusGroups(groups, 1000 + ttl);
    expect(next.map((entry) => entry.jid)).toEqual(['b']);
    expect(next[0]!.items.map((entry) => entry.id)).toEqual(['b2']);
    expect(expireStatusGroups(next, 1000 + ttl * 2)).toEqual([]);
  });

  test('calcula el próximo vencimiento futuro o null si ya no queda ninguno', () => {
    const ttl = STATUS_TTL_SECONDS;
    const groups = [group('a', [item('a1', 1000), item('a2', 2000)])];
    const nowMs = 1000 * 1000;
    expect(nextStatusExpiryMs(groups, nowMs)).toBe((1000 + ttl) * 1000);
    expect(nextStatusExpiryMs([group('old', [item('o', 10)])], (10 + ttl) * 1000)).toBeNull();
  });
});

describe('almacén único compartido de estados', () => {
  const source = read('src/scripts/status-presence.svelte.ts');

  test('carga una vez, escucha eventos y nunca hace una petición por fila', () => {
    expect(source).toContain('export const statusPresence');
    expect(source).toContain('if (started ||');
    expect(source).toContain('loadStatuses(force)');
    expect(source).toContain('onStatusUpdate(');
    expect(source).toContain('retryUntil');
    expect(source).toContain('scheduleExpiry');
    expect(source).not.toContain('setInterval');
    expect(source).toContain('expireStatusGroups');
  });

  test('se vacía al bloquear y al cambiar de cuenta, descartando respuestas en vuelo', () => {
    expect(source).toContain("window.addEventListener('shell-lock-changed'");
    expect(source).toContain('if (locked) {');
    expect(source).toContain('clear();');
    expect(source).toContain('onAccountChange((change) => {');
    expect(source).toContain("if (change.type === 'reset')");
    expect(source).toContain('sequence += 1');
    expect(source).toContain('generation !== accountGeneration()');
  });

  test('la fila solo lee el almacén y no pide estados', () => {
    const row = read('src/components/whatsapp/ChatRow.svelte');
    expect(row).toContain('statusPresence.tone(chat.jid)');
    expect(row).not.toContain('waStatusesList');
    expect(row).not.toContain('loadStatuses');
    expect(row).not.toContain('onStatusUpdate');
  });
});