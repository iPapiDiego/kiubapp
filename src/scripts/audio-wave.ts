import type { Message } from '../types/wa';

/** Lógica pura de la onda de audio: barras, avance, teclado y nota siguiente. */
export const MAX_BARS = 40;
export const MIN_BARS = 12;
export const BAR_WIDTH = 2;
export const BAR_STEP = 4;
export const WAVE_HEIGHT = 24;
const MIN_BAR = 3;
const MAX_BAR = 22;

export function barCount(width: number): number {
  const fit = Math.floor((width + BAR_STEP - BAR_WIDTH) / BAR_STEP);
  return Math.max(MIN_BARS, Math.min(MAX_BARS, Number.isFinite(fit) && fit > 0 ? fit : MAX_BARS));
}

/** Reparte los niveles 0–100 en `count` barras; sin niveles, todas quedan al mínimo. */
export function resampleLevels(levels: readonly number[] | undefined, count: number): number[] {
  const source = levels ?? [];
  return Array.from({ length: count }, (_, index) => {
    if (source.length === 0) return 0;
    const start = Math.floor((index * source.length) / count);
    const end = Math.max(start + 1, Math.floor(((index + 1) * source.length) / count));
    return Math.max(0, Math.min(100, Math.max(...source.slice(start, end))));
  });
}

/** Trazo SVG de barras centradas; la más alta del audio usa toda la altura. */
export function wavePath(bars: readonly number[]): string {
  const top = Math.max(1, ...bars);
  return bars.map((level, index) => {
    const height = Math.round(MIN_BAR + (level / top) * (MAX_BAR - MIN_BAR));
    const y = (WAVE_HEIGHT - height) / 2;
    const x = index * BAR_STEP;
    return `M${x} ${y + 1}a1 1 0 0 1 2 0v${height - 2}a1 1 0 0 1-2 0z`;
  }).join('');
}

/** La duración del elemento solo manda si concuerda con la del mensaje: en Ogg, WebKit la estima. */
export function playbackDuration(declared: number, measured: number): number {
  if (Number.isFinite(measured) && measured > 0 && (declared <= 0 || Math.abs(measured - declared) < 1.5)) {
    return measured;
  }
  return Math.max(1, declared);
}

export function playedFraction(position: number, duration: number): number {
  return duration > 0 ? Math.max(0, Math.min(1, position / duration)) : 0;
}

/** Posición destino de una tecla del control deslizante; `null` si la tecla no es suya. */
export function seekKey(key: string, position: number, duration: number): number | null {
  const step = duration > 30 ? 5 : 1;
  const page = Math.max(step, duration / 10);
  const targets: Record<string, number> = {
    ArrowLeft: position - step, ArrowDown: position - step,
    ArrowRight: position + step, ArrowUp: position + step,
    PageDown: position - page, PageUp: position + page,
    Home: 0, End: duration,
  };
  const target = targets[key];
  return target === undefined ? null : Math.max(0, Math.min(duration, target));
}

/** La nota de voz pegada a `current` y de la misma persona y chat; si no, ninguna. */
export function nextVoice(list: readonly Message[], current: Message): Message | null {
  const index = list.findIndex((item) => item.id === current.id && item.chat_jid === current.chat_jid);
  if (current.kind !== 'voice' || index < 0) return null;
  const next = list[index + 1];
  if (!next || next.kind !== 'voice' || !next.media || next.chat_jid !== current.chat_jid) return null;
  if (next.from_me !== current.from_me) return null;
  return current.from_me || next.sender_jid === current.sender_jid ? next : null;
}

/** Mapa con tope: al llenarse sale la entrada más antigua. */
export function boundedSet<K, V>(map: Map<K, V>, key: K, value: V, max: number): void {
  map.delete(key);
  map.set(key, value);
  if (map.size > max) map.delete(map.keys().next().value as K);
}
