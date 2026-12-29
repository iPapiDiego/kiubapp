import { clearPhotoAttempts, onPhoneRequest } from './conversation-media-retry';
import { onSaverChange } from './background-saver';
import type { Attachment, Message, MediaSource } from '../types/wa';
import { waMessageThumb, waMediaOpen, waMediaSaveAs, waOpenDocument } from '../lib/tauri/wa';
import { messageIdForClient, messagePreview } from './conversation-logic';
import { richCopyText } from './rich-message';

export type SendKind = 'image' | 'video' | 'audio' | 'document';

export const SEND_KINDS: { kind: SendKind; label: string }[] = [
  { kind: 'image', label: 'Foto' },
  { kind: 'video', label: 'Vídeo' },
  { kind: 'document', label: 'Documento' },
  { kind: 'audio', label: 'Audio' },
];
export const PLAYBACK_SPEEDS = [1, 1.5, 2] as const;
export const PHOTO_GROUP_MAX = 4;
export const STICKER_MAX_BYTES = 1024 * 1024;
export const STICKER_MAX_CONCURRENT = 3;
export const STICKER_MAX_RETRIES = 2;

export interface TaskLimiter {
  /** `release` libera la plaza antes de que la tarea termine. */
  run<T>(task: (release: () => void) => Promise<T>): Promise<T>;
}

/** Cola con límite de tareas simultáneas; el resto espera sin bloquear. */
export function createTaskLimiter(max: number): TaskLimiter {
  const limit = Math.max(1, Math.floor(max));
  let active = 0;
  const waiting: (() => void)[] = [];
  function pump(): void {
    while (active < limit && waiting.length > 0) {
      const start = waiting.shift();
      if (!start) break;
      active += 1;
      start();
    }
  }
  return {
    run<T>(task: (release: () => void) => Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        waiting.push(() => {
          let released = false;
          const release = (): void => {
            if (released) return;
            released = true;
            active -= 1;
            pump();
          };
          Promise.resolve()
            .then(() => task(release))
            .then(resolve, reject)
            .finally(release);
        });
        pump();
      });
    },
  };
}

export const stickerLimiter = createTaskLimiter(STICKER_MAX_CONCURRENT);
const stickerCache = new Map<string, Promise<string | null>>();

/** Solo stickers de menos de 1 MB se descargan solos al entrar en pantalla. */
export function stickerAutoDownload(message: Message): boolean {
  if (message.kind !== 'sticker' || !message.media) return false;
  const size = message.media.size;
  return Number.isFinite(size) && size < STICKER_MAX_BYTES;
}

/** Descarga el sticker original (con límite global) y reutiliza la caché. */
export function loadStickerImage(native: boolean, message: Message): Promise<string | null> {
  const key = `${message.chat_jid}:${message.id}`;
  const cached = stickerCache.get(key);
  if (cached) return cached;
  const request = (
    native
      ? stickerLimiter
          .run(() => openMediaSource(true, message))
          .then((source) => (typeof source?.url === 'string' && source.url ? source.url : null))
          .catch(() => null)
      : Promise.resolve(demoThumb(message))
  ).then((value) => {
    if (!value) stickerCache.delete(key);
    return value;
  });
  stickerCache.set(key, request);
  return request;
}

/** Olvida la URL de un sticker para que un reintento pida una nueva descarga. */
export function clearStickerImage(message: Message): void {
  stickerCache.delete(`${message.chat_jid}:${message.id}`);
}

export const IMAGE_MAX_BYTES = 5 * 1024 * 1024;
export const IMAGE_MAX_CONCURRENT = 3;

export const imageLimiter = createTaskLimiter(IMAGE_MAX_CONCURRENT);
const imageCache = new Map<string, Promise<string | null>>();

/** Vacía las cachés de autodescarga (stickers y fotos) al cambiar de cuenta. */
export const clearStickerCache = (): void => {
  stickerCache.clear();
  imageCache.clear();
  thumbCache.clear();
  clearPhotoAttempts();
};
if (typeof window !== 'undefined') {
  window.addEventListener('wa-media-cache-cleared', clearStickerCache);
}

/** Solo fotos de hasta 5 MiB se descargan solas al entrar en pantalla. */
export function imageAutoDownload(message: Message): boolean {
  if (message.kind !== 'image' || !message.media) return false;
  const size = message.media.size;
  return Number.isFinite(size) && size > 0 && size <= IMAGE_MAX_BYTES;
}

/** Descarga de foto con plaza; la suelta mientras espera al teléfono. */
export function runPhotoDownload<T>(message: Message, task: () => Promise<T>): Promise<T> {
  const key = `${message.chat_jid}:${message.id}`;
  return imageLimiter.run((release) => {
    const stop = onPhoneRequest((requested) => { if (requested === key) release(); });
    return task().finally(stop);
  });
}

/** URL que pinta una burbuja o tarjeta: la vista previa si existe. */
export function previewUrl(source: MediaSource | null | undefined): string | null {
  const url = source?.preview_url || source?.url;
  return typeof url === 'string' && url ? url : null;
}

/** Comparte la descarga en curso y conserva solo las respuestas válidas. */
export function loadPhotoImage(
  native: boolean,
  message: Message,
  source: (native: boolean, message: Message) => Promise<MediaSource> = openMediaSource,
  shouldStart: () => boolean = () => true,
): Promise<string | null> {
  const key = `${message.chat_jid}:${message.id}`;
  const cached = imageCache.get(key);
  if (cached) return cached;
  const task: Promise<string | null> = (!native
    ? Promise.resolve(demoThumb(message))
    : runPhotoDownload(message, () => shouldStart() ? source(true, message) : Promise.resolve(null))
      .then((result) => previewUrl(result)))
    .then((value) => {
      if (!value && imageCache.get(key) === task) imageCache.delete(key);
      return value;
    }, (error: unknown) => {
      if (imageCache.get(key) === task) imageCache.delete(key);
      throw error;
    });
  imageCache.set(key, task);
  return task;
}
/** Olvida una URL que dejó de poder mostrarse. */
export function clearPhotoImage(message: Message): void {
  imageCache.delete(`${message.chat_jid}:${message.id}`);
}

/** Suelta las cachés de stickers y fotos en memoria de un chat al vaciarlo. */
export function clearChatMediaCaches(chatJid: string): void {
  const prefix = `${chatJid}:`;
  for (const key of [...stickerCache.keys()]) if (key.startsWith(prefix)) stickerCache.delete(key);
  for (const key of [...imageCache.keys()]) if (key.startsWith(prefix)) imageCache.delete(key);
}

export const MEDIA_KINDS: ReadonlySet<Message['kind']> = new Set([
  'image', 'video', 'audio', 'voice', 'document', 'sticker',
]);

export interface MediaProgress {
  received: number;
  total: number;
  percent: number;
}

export function mediaUnavailable(message: Message): boolean {
  return MEDIA_KINDS.has(message.kind) && !message.media;
}

export function downloadPercent(received: number, total: number): number {
  if (!Number.isFinite(received) || !Number.isFinite(total) || total <= 0 || received <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(100, Math.round((received / total) * 100)));
}

export function progressFromEvent(received: number, total: number): MediaProgress {
  const r = Number.isFinite(received) && received > 0 ? received : 0;
  const t = Number.isFinite(total) && total > 0 ? total : 0;
  return { received: r, total: t, percent: downloadPercent(r, t) };
}

export function nextSpeed(speed: number): number {
  const index = PLAYBACK_SPEEDS.indexOf(speed as (typeof PLAYBACK_SPEEDS)[number]);
  return PLAYBACK_SPEEDS[(index + 1) % PLAYBACK_SPEEDS.length] ?? 1;
}

export function speedLabel(speed: number): string {
  return `${String(speed).replace('.', ',')}x`;
}

export { formatFileSize } from './attachment-send';

export function copyTextFor(message: Message): string {
  if (message.kind === 'deleted' || message.kind === 'waiting' || message.kind === 'system') return '';
  const rich = richCopyText(message);
  if (rich) return rich;
  return (message.text ?? message.caption ?? '').trim();
}

/** Agrupa fotos seguidas del mismo remitente para la rejilla del mockup. */
export function groupPhotoRuns(messages: readonly Message[]): Message[][] {
  const runs: Message[][] = [];
  let current: Message[] = [];
  const flush = () => {
    if (current.length > 0) runs.push(current);
    current = [];
  };
  for (const message of messages) {
    const isPhoto = message.kind === 'image' && message.media !== null;
    if (isPhoto) {
      const last = current[current.length - 1];
      const sameAuthor = !message.chat_jid.endsWith('@g.us') || last?.sender_jid === message.sender_jid;
      if (last && sameAuthor && last.from_me === message.from_me && current.length < PHOTO_GROUP_MAX) {
        current.push(message);
        continue;
      }
      flush();
      current = [message];
      continue;
    }
    flush();
    runs.push([message]);
  }
  flush();
  return runs;
}

/** Coordina reproductores para que solo suene un audio a la vez. */
export class PlaybackCoordinator {
  private stops = new Map<string, () => void>();
  private active: string | null = null;

  register(key: string, stop: () => void): void {
    this.stops.set(key, stop);
  }

  activate(key: string): void {
    if (this.active && this.active !== key) this.stops.get(this.active)?.();
    this.active = key;
  }

  release(key: string): void {
    this.stops.delete(key);
    if (this.active === key) this.active = null;
  }

  current(): string | null {
    return this.active;
  }
}

export const audioCoordinator = new PlaybackCoordinator();

interface PendingMediaInput {
  chatJid: string;
  kind: SendKind;
  caption: string | null;
  replyTo: Message | null;
  clientId: string;
  timestamp: number;
  /** Adjunto real de la bandeja; sin él se usan metadatos de ejemplo. */
  file?: Attachment;
}

function attachmentMedia(file: Attachment): NonNullable<Message['media']> {
  const photo = file.kind === 'image';
  return {
    mime: file.preview?.mime ?? demoMediaForKind(file.kind).mime,
    // La foto local nunca supera el tope de autodescarga: ya está en pantalla.
    size: photo && file.preview ? Math.min(file.size, IMAGE_MAX_BYTES) : file.size,
    duration_s: 0,
    file_name: file.name,
    has_thumb: photo && file.preview !== null,
  };
}

/** Copias locales de envíos: no se pueden volver a pedir, así que no se sueltan. */
const localPreviews = new Set<string>();

/** Muestra la copia local de una foto mientras se envía. */
export function seedLocalPreview(message: Message, url: string): void {
  localPreviews.add(message.id);
  thumbCache.set(message.id, Promise.resolve(url));
  imageCache.set(`${message.chat_jid}:${message.id}`, Promise.resolve(url));
}

/** Olvida la copia local: a partir de aquí se descarga el archivo enviado. */
export function forgetLocalPreview(message: Message): void {
  localPreviews.delete(message.id);
  thumbCache.delete(message.id);
  clearPhotoImage(message);
}

export function createPendingMediaMessage(input: PendingMediaInput): Message {
  const media = input.file ? attachmentMedia(input.file) : demoMediaForKind(input.kind);
  return {
    id: messageIdForClient(input.clientId),
    chat_jid: input.chatJid,
    sender_jid: '',
    sender_name: 'Tú',
    from_me: true,
    timestamp: input.timestamp,
    kind: input.kind,
    text: null,
    caption: input.caption,
    media,
    quoted: input.replyTo
      ? {
          id: input.replyTo.id,
          sender_name: input.replyTo.from_me ? 'Tú' : input.replyTo.sender_name,
          preview: messagePreview(input.replyTo),
        }
      : null,
    reactions: [],
    status: 'pending',
    edited: false,
    starred: false,
  };
}

export function demoMediaForKind(kind: SendKind): NonNullable<Message['media']> {
  if (kind === 'video') {
    return {
      mime: 'video/mp4', size: 2_400_000, duration_s: 18, file_name: 'clip.mp4', has_thumb: true,
    };
  }
  if (kind === 'audio') {
    return {
      mime: 'audio/ogg', size: 68_000, duration_s: 12, file_name: 'audio.ogg', has_thumb: false,
    };
  }
  if (kind === 'document') {
    return {
      mime: 'application/pdf', size: 248_000, duration_s: 0, file_name: 'documento.pdf',
      has_thumb: false,
    };
  }
  return {
    mime: 'image/svg+xml', size: 186_000, duration_s: 0, file_name: 'foto.jpg', has_thumb: true,
  };
}

const PALETTES: [string, string, string][] = [
  ['#0b7285', '#74c0fc', '#ffe066'],
  ['#5c7cfa', '#a5d8ff', '#ffd8a8'],
  ['#2b8a3e', '#8ce99a', '#fff3bf'],
  ['#9c36b5', '#eebefa', '#ffe066'],
  ['#e8590c', '#ffc078', '#fff3bf'],
];

function hashText(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  return hash;
}

function encodeSvg(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function escapeXml(value: string): string {
  return value.replace(/[<>&"']/g, (char) => {
    const map: Record<string, string> = {
      '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;',
    };
    return map[char] ?? '';
  });
}

/** Imagen SVG local inventada para miniaturas y visor en modo demo. */
export function demoThumb(message: Message): string {
  const hash = hashText(message.id);
  const [c1, c2, c3] = PALETTES[hash % PALETTES.length] ?? PALETTES[0]!;
  if (message.kind === 'sticker') {
    return encodeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 160">'
      + '<circle cx="80" cy="80" r="70" fill="#ffe066"/>'
      + '<circle cx="58" cy="66" r="8" fill="#343a40"/><circle cx="102" cy="66" r="8" fill="#343a40"/>'
      + '<path d="M48 98q32 30 64 0" fill="none" stroke="#343a40" stroke-width="8" '
      + 'stroke-linecap="round"/></svg>',
    );
  }
  if (message.kind === 'video') {
    const title = escapeXml(message.caption?.trim() || message.media?.file_name || 'Vídeo');
    return encodeSvg(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360">`
      + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">`
      + `<stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>`
      + `</linearGradient></defs><rect width="640" height="360" fill="url(#g)"/>`
      + `<rect y="250" width="640" height="110" fill="#000000" opacity="0.22"/>`
      + `<circle cx="320" cy="155" r="44" fill="#ffffff" opacity="0.9"/>`
      + `<polygon points="306,132 306,178 348,155" fill="${c1}"/>`
      + `<text x="24" y="326" font-family="system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Ubuntu, Cantarell, sans-serif" font-size="22" fill="#ffffff">`
      + `${title}</text></svg>`,
    );
  }
  const rawWidth = Number(message.media?.width);
  const rawHeight = Number(message.media?.height);
  const hasSize = Number.isFinite(rawWidth) && Number.isFinite(rawHeight)
    && rawWidth > 0 && rawHeight > 0;
  const boxWidth = hasSize ? rawWidth : 800;
  const boxHeight = hasSize ? rawHeight : 520;
  const scale = `scale(${boxWidth / 800} ${boxHeight / 520})`;
  const shape = hash % 2 === 0
    ? '<path d="M0 390 Q200 300 400 380 T800 350 V520 H0Z" fill="#ffffff" opacity="0.28"/>'
    : '<path d="M0 340 Q240 420 480 350 T800 380 V520 H0Z" fill="#ffffff" opacity="0.26"/>';
  return encodeSvg(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${boxWidth} ${boxHeight}">`
    + `<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">`
    + `<stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/>`
    + `</linearGradient></defs><g transform="${scale}">`
    + `<rect width="800" height="520" fill="url(#g)"/>`
    + `<circle cx="${560 + (hash % 80)}" cy="120" r="66" fill="${c3}" opacity="0.85"/>`
    + shape
    + '<path d="M0 450 Q260 390 520 445 T800 430 V520 H0Z" fill="#0b3d4a" opacity="0.25"/>'
    + '</g></svg>',
  );
}

const thumbCache = new Map<string, Promise<string | null>>();

onSaverChange((saving) => {
  if (!saving) return;
  for (const id of thumbCache.keys()) if (!localPreviews.has(id)) thumbCache.delete(id);
});

/** Miniatura real (Tauri) o SVG local (demo), con caché en memoria. */
export function loadThumbnail(native: boolean, message: Message, key = message.id): Promise<string | null> {
  const cached = thumbCache.get(key);
  if (cached) return cached;
  const task = !native
    ? Promise.resolve(demoThumb(message))
    : waMessageThumb(message.chat_jid, message.id)
      .then((result) => {
        const png = result?.png;
        return typeof png === 'string' && png.startsWith('data:image/') ? png : null;
      })
      .catch(() => null);
  if (thumbCache.size >= 400) thumbCache.clear();
  thumbCache.set(key, task);
  return task;
}

/** Decodifica antes de abrir el visor para que no aparezca vacío un instante. */
export async function predecodeImage(url: string): Promise<void> {
  if (typeof Image === 'undefined') return;
  const image = new Image();
  image.src = url;
  await image.decode?.().catch(() => {});
}

export function openMediaSource(native: boolean, message: Message): Promise<MediaSource> {
  if (!native) {
    return Promise.resolve({
      url: demoThumb(message),
      mime: message.media?.mime ?? 'image/svg+xml',
    });
  }
  return waMediaOpen(message.chat_jid, message.id);
}

export function saveMediaAs(native: boolean, message: Message): Promise<boolean> {
  if (!native) return Promise.resolve(true);
  return waMediaSaveAs(message.chat_jid, message.id);
}

export function openDocumentSafely(native: boolean, message: Message): Promise<void> {
  if (!native) return Promise.resolve();
  return waOpenDocument(message.chat_jid, message.id);
}
