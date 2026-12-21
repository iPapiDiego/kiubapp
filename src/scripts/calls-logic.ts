import type { WaCall } from '../types/wa';
import { normalizeSearch } from './chats-logic';

export type CallFilter = 'all' | 'missed' | 'video' | 'group';

export interface CallGroup {
  chatJid: string;
  name: string;
  calls: WaCall[];
  latest: WaCall;
}

const SHORT_MONTHS = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
];

export function isGroupCall(call: WaCall): boolean {
  return call.chat_jid.endsWith('@g.us');
}

export function matchesCallFilter(call: WaCall, filter: CallFilter): boolean {
  if (filter === 'missed') return call.direction === 'missed';
  if (filter === 'video') return call.kind === 'video';
  if (filter === 'group') return isGroupCall(call);
  return true;
}

function sortCalls(calls: readonly WaCall[]): WaCall[] {
  return [...calls].sort((a, b) => b.timestamp - a.timestamp || a.id.localeCompare(b.id));
}

/** Filtra y ordena llamadas por fecha descendente con búsqueda sin acentos. */
export function filterCalls(
  calls: readonly WaCall[],
  filter: CallFilter,
  query = '',
): WaCall[] {
  const needle = normalizeSearch(query);
  return sortCalls(
    calls.filter(
      (call) =>
        matchesCallFilter(call, filter) &&
        (!needle || normalizeSearch(call.name).includes(needle)),
    ),
  );
}

export function missedCallCount(calls: readonly WaCall[]): number {
  return calls.filter((call) => call.direction === 'missed').length;
}

/** Agrupa por conversación conservando la llamada más reciente como resumen. */
export function groupCallsByChat(calls: readonly WaCall[]): CallGroup[] {
  const groups = new Map<string, WaCall[]>();
  for (const call of sortCalls(calls)) {
    const list = groups.get(call.chat_jid);
    if (list) list.push(call);
    else groups.set(call.chat_jid, [call]);
  }
  return [...groups.entries()]
    .map(([chatJid, list]) => ({
      chatJid,
      name: list[0]!.name,
      calls: list,
      latest: list[0]!,
    }))
    .sort((a, b) => b.latest.timestamp - a.latest.timestamp);
}

function durationMinutes(call: WaCall): string {
  if (call.duration_s === null || call.duration_s === undefined) return '';
  return `${Math.max(1, Math.round(call.duration_s / 60))} min`;
}

/** Resumen de fila: «Videollamada saliente · 18 min» o «Llamada perdida». */
export function callSummary(call: WaCall): string {
  const video = call.kind === 'video';
  const group = isGroupCall(call);
  const base = video
    ? group
      ? 'Videollamada grupal'
      : 'Videollamada'
    : group
      ? 'Llamada grupal'
      : 'Llamada';
  if (call.direction === 'missed') return `${video ? 'Videollamada' : 'Llamada'} perdida`;
  const seconds = durationMinutes(call);
  const direction = call.direction === 'in' ? 'entrante' : 'saliente';
  const label = group ? base : `${base} ${direction}`;
  return `${label}${seconds ? ` · ${seconds}` : ''}`;
}

/** Título del historial: «Videollamada saliente», «Llamada de voz entrante». */
export function callTitle(call: WaCall): string {
  const video = call.kind === 'video';
  if (call.direction === 'missed') return `${video ? 'Videollamada' : 'Llamada'} perdida`;
  const direction = call.direction === 'in' ? 'entrante' : 'saliente';
  return video ? `Videollamada ${direction}` : `Llamada de voz ${direction}`;
}

function dayDifference(timestamp: number, nowSeconds: number): number {
  const date = new Date(timestamp * 1000);
  const now = new Date(nowSeconds * 1000);
  const start = (value: Date): number =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  return Math.round((start(now) - start(date)) / 86_400_000);
}

/** Hora compacta de la lista: «13:10» hoy, «Ayer» o «18 dic». */
export function formatCallListTime(timestamp: number, nowSeconds: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const date = new Date(timestamp * 1000);
  const now = new Date(nowSeconds * 1000);
  const diff = dayDifference(timestamp, nowSeconds);
  if (diff <= 0) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }
  if (diff === 1) return 'Ayer';
  const day = date.getDate();
  const month = SHORT_MONTHS[date.getMonth()];
  return date.getFullYear() === now.getFullYear()
    ? `${day} ${month}`
    : `${day} ${month} ${date.getFullYear()}`;
}

/** Fecha del historial: «Hoy, 13:10», «Ayer, 18:15» o «12 dic, 11:20». */
export function formatCallDate(timestamp: number, nowSeconds: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const date = new Date(timestamp * 1000);
  const now = new Date(nowSeconds * 1000);
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  const diff = dayDifference(timestamp, nowSeconds);
  if (diff <= 0) return `Hoy, ${time}`;
  if (diff === 1) return `Ayer, ${time}`;
  const day = date.getDate();
  const month = SHORT_MONTHS[date.getMonth()];
  return date.getFullYear() === now.getFullYear()
    ? `${day} ${month}, ${time}`
    : `${day} ${month} ${date.getFullYear()}, ${time}`;
}

export function formatCallDuration(seconds: number | null): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds <= 0) {
    return '';
  }
  const total = Math.round(seconds);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function callSubtitle(call: WaCall, nowSeconds: number): string {
  const date = formatCallDate(call.timestamp, nowSeconds);
  return `${date} · ${call.kind === 'video' ? 'Calidad HD' : 'Cifrada'}`;
}

export function shortName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return 'contacto';
  return trimmed.split(/\s+/)[0] ?? trimmed;
}
