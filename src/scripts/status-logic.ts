import type { WaStatusGroup, WaStatusItem } from '../types/wa';

export const STATUS_ITEM_MS = 5000;

export const STATUS_COLORS = [
  '#006033',
  '#0f7b45',
  '#44664d',
  '#8e3440',
  '#2c4e36',
  '#ad4c57',
] as const;

const SHORT_MONTHS = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
];

function latestTimestamp(group: WaStatusGroup): number {
  return group.items.reduce((max, item) => Math.max(max, item.timestamp), 0);
}

function dayDifference(timestamp: number, nowSeconds: number): number {
  const date = new Date(timestamp * 1000);
  const now = new Date(nowSeconds * 1000);
  const start = (value: Date): number =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  return Math.round((start(now) - start(date)) / 86_400_000);
}

export function formatStatusDate(timestamp: number, nowSeconds: number): string {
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

export function statusTime(timestamp: number): string {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const date = new Date(timestamp * 1000);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function isGroupUnviewed(group: WaStatusGroup): boolean {
  return group.items.some((item) => !item.viewed);
}

/** El sidecar guarda los estados propios como un grupo llamado «Tú». */
export function isOwnStatusGroup(group: WaStatusGroup): boolean {
  return group.name === 'Tú';
}

export function countNewStatuses(groups: readonly WaStatusGroup[]): number {
  return groups.filter((group) => !isOwnStatusGroup(group) && isGroupUnviewed(group)).length;
}

/** Separa Mi estado (propio), Recientes (sin ver) y Vistos, por actividad más reciente. */
export function splitStatusGroups(groups: readonly WaStatusGroup[]): {
  own: WaStatusGroup[];
  recent: WaStatusGroup[];
  viewed: WaStatusGroup[];
} {
  const sort = (list: WaStatusGroup[]): WaStatusGroup[] =>
    [...list].sort((a, b) => latestTimestamp(b) - latestTimestamp(a));
  const others = groups.filter((group) => !isOwnStatusGroup(group));
  return {
    own: sort(groups.filter(isOwnStatusGroup)),
    recent: sort(others.filter(isGroupUnviewed)),
    viewed: sort(others.filter((group) => !isGroupUnviewed(group))),
  };
}

function itemsSuffix(items: readonly WaStatusItem[]): string {
  if (items.length <= 1) return '';
  const images = items.filter((item) => item.kind === 'image').length;
  const videos = items.filter((item) => item.kind === 'video').length;
  if (images === items.length) return ` · ${images} fotos`;
  if (videos === items.length) return ` · ${videos} vídeos`;
  return ` · ${items.length} estados`;
}

/** Resumen de la lista: «Hace 18 min · 2 fotos», «Hoy, 10:20» o «Ayer, 21:05». */
export function statusGroupSummary(group: WaStatusGroup, nowSeconds: number): string {
  const timestamp = latestTimestamp(group);
  const diffSeconds = Math.max(0, nowSeconds - timestamp);
  const relative =
    diffSeconds < 3600
      ? `Hace ${Math.max(1, Math.floor(diffSeconds / 60))} min`
      : formatStatusDate(timestamp, nowSeconds);
  return `${relative}${itemsSuffix(group.items)}`;
}

export function clampStatusIndex(index: number, total: number): number {
  if (total <= 0) return 0;
  return Math.min(total - 1, Math.max(0, index));
}

export function statusProgress(elapsed: number, duration = STATUS_ITEM_MS): number {
  if (!Number.isFinite(elapsed) || elapsed <= 0 || duration <= 0) return 0;
  return Math.min(1, elapsed / duration);
}

export function statusPostError(text: string): string {
  const length = Array.from(text.trim()).length;
  if (length < 1) return 'Escribe un estado antes de publicarlo.';
  if (length > 700) return 'El estado no puede superar los 700 caracteres.';
  return '';
}

export function statusReplyError(text: string): string {
  const length = Array.from(text.trim()).length;
  if (length < 1) return 'Escribe una respuesta.';
  if (length > 65536) return 'La respuesta es demasiado larga.';
  return '';
}

export function validStatusColor(value: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(value);
}

/** Fondo SVG local determinista para estados de imagen/vídeo en demo. */
export function statusPreviewDataUrl(item: WaStatusItem): string {
  const seed = Array.from(item.id).reduce((sum, char) => sum + char.charCodeAt(0), 0);
  const palettes = [
    ['#006033', '#7bda9a', '#f6fbf3'],
    ['#44664d', '#99bea0', '#e5eae2'],
    ['#8a6d3b', '#e6d3a3', '#f6fbf3'],
    ['#8e3440', '#ffb2b7', '#f0f5ed'],
  ];
  const palette = palettes[seed % palettes.length]!;
  const cx = 110 + (seed % 120);
  const cy = 90 + (seed % 90);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 420" preserveAspectRatio="xMidYMid slice">` +
    `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
    `<stop offset="0" stop-color="${palette[0]}"/><stop offset="0.6" stop-color="${palette[1]}"/>` +
    `<stop offset="1" stop-color="${palette[2]}"/></linearGradient>` +
    `<radialGradient id="s"><stop offset="0" stop-color="#ffffff" stop-opacity="0.7"/>` +
    `<stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="480" height="420" fill="url(#g)"/>` +
    `<circle cx="${cx}" cy="${cy}" r="150" fill="url(#s)"/>` +
    `<path d="M0 330 C120 260 240 390 480 280 L480 420 L0 420 Z" fill="${palette[0]}" ` +
    `fill-opacity="0.45"/></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Conserva el estado elegido mientras siga disponible. En modo real nunca
 * elige otro estado sin acción del usuario; en demo mantiene el primero.
 * Si se abrió desde un chat (`requestedJid`), espera a que cargue esa persona
 * y nunca salta a otra mientras siga siendo la solicitada.
 */
export function resolveStatusSelection(
  currentJid: string | null,
  availableJids: readonly string[],
  allowAutoSelect: boolean,
  requestedJid: string | null = null,
): string | null {
  if (requestedJid !== null) return requestedJid;
  if (currentJid !== null && availableJids.includes(currentJid)) return currentJid;
  if (allowAutoSelect) return availableJids[0] ?? null;
  return null;
}

export interface StatusViewerGate {
  sectionVisible: boolean;
  windowVisible: boolean;
  windowFocused: boolean;
  appLocked: boolean;
}

export type StatusContentPhase = 'loading' | 'ready' | 'error';

export interface StatusTimerInput {
  gate: StatusViewerGate;
  paused: boolean;
  phase: StatusContentPhase;
  composerOpen: boolean;
  /** Hay texto a medio escribir en la respuesta: el avance queda pausado. */
  replyDraft?: boolean;
  item: Pick<WaStatusItem, 'kind'>;
  videoDriven: boolean;
  videoDurationMs: number;
}

/** El temporizador solo corre con contenido listo, visible, desenfocado y sin compositor. */
export function statusTimerActive(input: StatusTimerInput): boolean {
  if (!statusViewerCanRun(input.gate) || input.paused || input.composerOpen) return false;
  if (input.replyDraft === true) return false;
  if (input.phase !== 'ready') return false;
  if (!input.videoDriven) return true;
  return Number.isFinite(input.videoDurationMs) && input.videoDurationMs > 0;
}

/** Primer estado sin ver de una persona; si ya no queda ninguno, empieza por el primero. */
export function initialStatusIndex(items: readonly Pick<WaStatusItem, 'viewed'>[]): number {
  const index = items.findIndex((item) => !item.viewed);
  return index < 0 ? 0 : index;
}

export type StatusEscapeAction = 'ignore' | 'blur' | 'return';

/**
 * Decisión de Esc en Estados: sin chat de origen no hace nada; con el foco en
 * la respuesta solo suelta el foco para conservar el texto; después vuelve.
 */
export function statusEscapeAction(chatOrigin: boolean, editingReply: boolean): StatusEscapeAction {
  if (!chatOrigin) return 'ignore';
  return editingReply ? 'blur' : 'return';
}

/** Duración del estado: la del vídeo real o 5 s para textos, fotos y demo. */
export function statusSlideDurationMs(
  input: Pick<StatusTimerInput, 'item' | 'videoDriven' | 'videoDurationMs'>,
): number {
  if (input.videoDriven && input.item.kind === 'video') {
    return Number.isFinite(input.videoDurationMs) && input.videoDurationMs > 0
      ? input.videoDurationMs
      : 0;
  }
  return STATUS_ITEM_MS;
}

/** La barra avanza cuando el tiempo visible alcanza la duración efectiva. */
export function statusShouldAdvance(elapsedMs: number, durationMs: number): boolean {
  return Number.isFinite(elapsedMs) && Number.isFinite(durationMs)
    && durationMs > 0 && elapsedMs >= durationMs;
}

/** Solo se marca visto cuando el contenido real ya está listo y a la vista. */
export function statusShouldMarkSeen(
  gate: StatusViewerGate,
  phase: StatusContentPhase,
  paused: boolean,
): boolean {
  return !paused && phase === 'ready' && statusViewerCanRun(gate);
}

/** El visor solo avanza, marca vistos y descarga medios cuando está a la vista. */
export function statusViewerCanRun(gate: StatusViewerGate): boolean {
  return gate.sectionVisible && gate.windowVisible && gate.windowFocused && !gate.appLocked;
}

/** Perder la visibilidad deja el visor en pausa; recuperarla no lo reanuda solo. */
export function statusViewerPaused(paused: boolean, gate: StatusViewerGate): boolean {
  return paused || !statusViewerCanRun(gate);
}

export interface StatusPosition {
  jid: string;
  index: number;
  ended: boolean;
}

/**
 * Calcula el siguiente estado entre grupos; `ended` indica fin de la lista.
 * Con `single`, abierto desde un chat, no sale de esa persona: al acabar avisa
 * con `ended` y hacia atrás no cruza al grupo anterior.
 */
export function advanceStatusPosition(
  groups: readonly WaStatusGroup[],
  currentJid: string,
  index: number,
  delta: number,
  single = false,
): StatusPosition | null {
  const groupIndex = groups.findIndex((group) => group.jid === currentJid);
  if (groupIndex < 0) return null;
  const group = groups[groupIndex]!;
  const next = index + delta;
  if (next >= 0 && next < group.items.length) {
    return { jid: currentJid, index: next, ended: false };
  }
  if (single) {
    if (delta > 0) return { jid: currentJid, index, ended: true };
    return null;
  }
  if (delta > 0 && groupIndex === groups.length - 1) {
    return { jid: currentJid, index, ended: true };
  }
  const targetIndex = (groupIndex + (delta > 0 ? 1 : -1) + groups.length) % groups.length;
  const target = groups[targetIndex]!;
  return {
    jid: target.jid,
    index: delta > 0 ? 0 : Math.max(0, target.items.length - 1),
    ended: false,
  };
}

/** Una lista pedida antes de marcar un estado no puede devolverlo a «sin ver». */
export function keepViewed(groups: WaStatusGroup[], seen: ReadonlySet<string>): WaStatusGroup[] {
  if (seen.size === 0) return groups;
  return groups.map((group) => ({
    ...group,
    items: group.items.map((item) =>
      !item.viewed && seen.has(`${group.jid}:${item.id}`) ? { ...item, viewed: true } : item,
    ),
  }));
}
