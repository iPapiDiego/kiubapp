import { describe, expect, test } from 'bun:test';
import type { WaCall } from '../../src/types/wa';
import {
  callSubtitle,
  callSummary,
  callTitle,
  filterCalls,
  formatCallDate,
  formatCallDuration,
  formatCallListTime,
  groupCallsByChat,
  isGroupCall,
  missedCallCount,
  shortName,
} from '../../src/scripts/calls-logic';

const NOW = Math.floor(new Date(2026, 11, 20, 22, 0, 0).getTime() / 1000);
const call = (overrides: Partial<WaCall> & { id: string }): WaCall => ({
  chat_jid: '34600000001@s.whatsapp.net',
  name: 'Sofía Martínez',
  direction: 'out',
  kind: 'video',
  timestamp: NOW - 3600,
  duration_s: 1104,
  ...overrides,
});

const calls: WaCall[] = [
  call({ id: 'a' }),
  call({ id: 'b', direction: 'in', kind: 'voice', timestamp: NOW - 86400 * 4, duration_s: 432 }),
  call({
    id: 'c',
    chat_jid: '120363000000000003@g.us',
    name: 'Familia',
    direction: 'in',
    kind: 'video',
    timestamp: NOW - 86400,
    duration_s: 2520,
  }),
  call({
    id: 'd',
    chat_jid: '34600000002@s.whatsapp.net',
    name: 'Mateo Rivera',
    direction: 'missed',
    kind: 'voice',
    timestamp: NOW - 7200,
    duration_s: null,
  }),
];

describe('lógica de Llamadas', () => {
  test('filtra por perdidas, vídeo y grupales', () => {
    expect(filterCalls(calls, 'all').map((c) => c.id)).toEqual(['a', 'd', 'c', 'b']);
    expect(filterCalls(calls, 'missed').map((c) => c.id)).toEqual(['d']);
    expect(filterCalls(calls, 'video').map((c) => c.id)).toEqual(['a', 'c']);
    expect(filterCalls(calls, 'group').map((c) => c.id)).toEqual(['c']);
    expect(isGroupCall(calls[2]!)).toBe(true);
    expect(missedCallCount(calls)).toBe(1);
  });

  test('busca por nombre sin distinguir acentos', () => {
    expect(filterCalls(calls, 'all', 'SOFIA').map((c) => c.id)).toEqual(['a', 'b']);
    expect(filterCalls(calls, 'all', 'mateo').map((c) => c.id)).toEqual(['d']);
    expect(filterCalls(calls, 'all', 'nadie')).toEqual([]);
  });

  test('agrupa por chat con la llamada más reciente primero', () => {
    const groups = groupCallsByChat(calls);
    expect(groups.map((g) => g.name)).toEqual(['Sofía Martínez', 'Mateo Rivera', 'Familia']);
    expect(groups[0]!.calls.map((c) => c.id)).toEqual(['a', 'b']);
    expect(groups[0]!.latest.id).toBe('a');
  });

  test('resúmenes, títulos y duración', () => {
    expect(callSummary(calls[0]!)).toBe('Videollamada saliente · 18 min');
    expect(callSummary(calls[1]!)).toBe('Llamada entrante · 7 min');
    expect(callSummary(calls[2]!)).toBe('Videollamada grupal · 42 min');
    expect(callSummary(calls[3]!)).toBe('Llamada perdida');
    expect(callTitle(calls[1]!)).toBe('Llamada de voz entrante');
    expect(callTitle(calls[0]!)).toBe('Videollamada saliente');
    expect(formatCallDuration(1104)).toBe('18:24');
    expect(formatCallDuration(432)).toBe('07:12');
    expect(formatCallDuration(null)).toBe('');
  });

  test('formatos de fecha del historial y lista', () => {
    const today = Math.floor(new Date(2026, 11, 20, 13, 10).getTime() / 1000);
    const yesterday = Math.floor(new Date(2026, 11, 19, 16, 0).getTime() / 1000);
    const earlier = Math.floor(new Date(2026, 11, 18, 12, 0).getTime() / 1000);
    expect(formatCallListTime(today, NOW)).toBe('13:10');
    expect(formatCallListTime(yesterday, NOW)).toBe('Ayer');
    expect(formatCallListTime(earlier, NOW)).toBe('18 dic');
    expect(formatCallDate(today, NOW)).toBe('Hoy, 13:10');
    expect(formatCallDate(earlier, NOW)).toBe('18 dic, 12:00');
    expect(callSubtitle(calls[0]!, NOW)).toBe('Hoy, 21:00');
    expect(callSubtitle(calls[1]!, NOW)).toBe('16 dic, 22:00');
    expect(callSummary(call({ id: 'nodur', direction: 'out', duration_s: null }))).toBe(
      'Videollamada saliente',
    );
    expect(shortName('Sofía Martínez')).toBe('Sofía');
  });
});
