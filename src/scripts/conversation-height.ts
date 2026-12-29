import type { Message } from '../types/wa';
import { fittedMediaHeight, mediaBox } from './conversation-media-box';
import { effectiveMediaSize, mediaBoxForMessage } from './conversation-media-size';
import { WAITING_MESSAGE_TEXT } from './message-kinds';

const ROW_PADDING = 4;
const BUBBLE_PADDING = 24;
const BUBBLE_BORDER = 2;
const CHILD_GAP = 4;
const META_HEIGHT = 16;
const LINE_HEIGHT = 20;
const QUOTE_HEIGHT = 44;
const CHAR_WIDTH = 7;
const META_INLINE_WIDTH = 52;
const META_INLINE_HEIGHT = 24;
const MEDIA_KINDS: ReadonlySet<Message['kind']> = new Set([
  'image', 'video', 'audio', 'voice', 'document', 'sticker',
]);

export interface HeightEstimateOptions {
  group?: readonly Message[];
  /** Ancho visible de la lista en px; sin valor usa un escritorio típico. */
  width?: number;
  /** Estima la hora en la misma línea del texto corto (layout actual de la burbuja). */
  inlineMeta?: boolean;
  /** Escala del texto de la app (--app-text-scale); 1 por defecto. */
  scale?: number;
}

function estimateTextLines(text: string, charsPerLine: number): number {
  const limit = Math.max(8, Math.floor(charsPerLine));
  let lines = 0;
  for (const paragraph of text.split('\n')) {
    lines += Math.max(1, Math.ceil(Array.from(paragraph).length / limit));
  }
  return lines;
}

function mediaCaption(message: Message, group: readonly Message[]): string {
  if (group.length > 1) {
    for (let i = group.length - 1; i >= 0; i -= 1) {
      const value = group[i]?.caption?.trim();
      if (value) return value;
    }
    return '';
  }
  return message.caption?.trim() ?? '';
}

function singleMediaBox(message: Message, group: readonly Message[]) {
  if (group.length > 1) return null;
  if (message.kind === 'image') return mediaBoxForMessage(message, 'image');
  if (message.kind === 'video') return mediaBoxForMessage(message, 'video');
  return null;
}

/** Alto real de la cita (remitente + tipo/texto y miniatura opcional) en la burbuja. */
function quotedHeight(quoted: NonNullable<Message['quoted']>, scale: number): number {
  const textBlock = 32 * scale;
  return (quoted.has_thumb ? Math.max(40, textBlock) : textBlock) + 10;
}

function mediaHeight(message: Message, group: readonly Message[], innerWidth: number): number {
  if (message.media === null && MEDIA_KINDS.has(message.kind)) return 46;
  if (message.kind === 'image') {
    if (group.length > 1) {
      const tileWidth = Math.max(60, (innerWidth - 8) / 2);
      const rows = Math.ceil(group.length / 2);
      return rows * ((tileWidth * 10) / 16) + (rows - 1) * 8;
    }
    return fittedMediaHeight(mediaBox(effectiveMediaSize(message), 'image'), innerWidth);
  }
  if (message.kind === 'video') {
    return fittedMediaHeight(mediaBox(effectiveMediaSize(message), 'video'), innerWidth);
  }
  if (message.kind === 'audio' || message.kind === 'voice') return 36;
  if (message.kind === 'document') return 90;
  if (message.kind === 'sticker') return 176;
  return 62;
}

/** Alto de la tarjeta de enlace; la miniatura reserva 64 px cargada o no. */
function linkCardHeight(link: NonNullable<Message['link']>, inner: number, scale: number): number {
  const column = Math.min(320, inner) - 18 - (link.has_thumb ? 72 : 0);
  const chars = column / (6.5 * scale);
  const clamped = (text: string) => (text ? Math.min(2, estimateTextLines(text, chars)) : 0);
  const textHeight = clamped(link.title) * 18
    + (clamped(link.description) + estimateTextLines(link.domain, chars)) * 16;
  return Math.max(link.has_thumb ? 64 : 0, textHeight * scale) + 18;
}

/** Altura estimada para la virtualización antes de medir el DOM real. */
export function estimateMessageHeight(
  message: Message,
  options: HeightEstimateOptions = {},
): number {
  const group = options.group && options.group.length > 1 ? options.group : [];
  const listWidth = options.width && options.width > 0 ? options.width : 720;
  const scale = options.scale && options.scale > 0 ? options.scale : 1;
  const lineHeight = LINE_HEIGHT * scale;
  const metaHeight = META_HEIGHT * scale;
  const charWidth = CHAR_WIDTH * scale;
  const contentWidth = Math.max(200, listWidth - 48);
  const bubbleMax = contentWidth * 0.72;
  const padH = message.from_me ? 32 : 24;
  const quote = message.quoted ? QUOTE_HEIGHT : 0;
  const reactions = message.reactions.length > 0
    ? 12 + (Math.ceil(message.reactions.length / 4) - 1) * 24
    : 0;
  if (message.kind === 'deleted') return 50 + lineHeight + quote + reactions;
  if (message.kind === 'system') return 24;
  if (message.kind === 'text' || message.kind === 'waiting') {
    const body = message.kind === 'waiting' ? WAITING_MESSAGE_TEXT : message.text ?? '';
    const inner = Math.max(80, bubbleMax - padH - BUBBLE_BORDER - 8);
    const trimmed = body.trim();
    const lines = trimmed ? estimateTextLines(body, inner / charWidth) : 0;
    const card = message.link ? CHILD_GAP + linkCardHeight(message.link, inner, scale) : 0;
    if (options.inlineMeta) {
      const metaH = META_INLINE_HEIGHT * scale;
      const quoteH = message.quoted ? quotedHeight(message.quoted, scale) : 0;
      const quoteGap = message.quoted ? CHILD_GAP : 0;
      const inline = Boolean(
        lines === 1 && trimmed && !body.includes('\n') &&
        Array.from(trimmed).length * charWidth + 8 + META_INLINE_WIDTH * scale <= inner,
      );
      if (inline) {
        return ROW_PADDING + BUBBLE_PADDING + BUBBLE_BORDER + quoteH + quoteGap
          + Math.max(lineHeight, metaH) + card + reactions;
      }
      const bodyHeight = lines > 0 ? lines * lineHeight : 0;
      const metaRow = lines > 0 ? CHILD_GAP + metaH : metaH;
      return ROW_PADDING + BUBBLE_PADDING + BUBBLE_BORDER + quoteH + quoteGap
        + bodyHeight + metaRow + card + reactions;
    }
    const bodyHeight = lines > 0 ? CHILD_GAP + lines * lineHeight : 0;
    return ROW_PADDING + BUBBLE_PADDING + BUBBLE_BORDER + metaHeight
      + quote + bodyHeight + card + reactions;
  }
  const isVoice = message.kind === 'voice' || message.kind === 'audio';
  const isSticker = message.kind === 'sticker';
  const paddingV = isSticker ? 0 : BUBBLE_PADDING;
  const border = isSticker ? 0 : BUBBLE_BORDER;
  const mediaInner = Math.max(120, Math.min(444, bubbleMax) - padH - BUBBLE_BORDER);
  const mediaH = mediaHeight(message, group, mediaInner);
  const box = singleMediaBox(message, group);
  const naturalWidth = box ? box.width : 288;
  const caption = mediaCaption(message, group);
  let bubbleWidth = Math.min(naturalWidth + padH + BUBBLE_BORDER, bubbleMax);
  if (isSticker) bubbleWidth = 176;
  else if (message.kind === 'image' && group.length > 1) {
    bubbleWidth = Math.min(444, bubbleMax);
  } else if (isVoice) bubbleWidth = Math.min(300, bubbleMax);
  const bubblePadH = isSticker ? 0 : padH + BUBBLE_BORDER;
  const captionInner = Math.max(
    80,
    bubbleWidth - bubblePadH - (isVoice ? 0 : 56) - 8,
  );
  const captionLines = caption ? estimateTextLines(caption, captionInner / charWidth) : 0;
  if (options.inlineMeta) {
    const metaH = META_INLINE_HEIGHT * scale;
    const quoteH = message.quoted ? quotedHeight(message.quoted, scale) : 0;
    const quoteGap = message.quoted ? CHILD_GAP : 0;
    let captionBottom = 0;
    if (!isVoice && caption) {
      const wrapInner = Math.max(80, bubbleWidth - bubblePadH - 8);
      const wrapLines = estimateTextLines(caption, wrapInner / charWidth);
      const beside = wrapLines === 1
        && Array.from(caption).length * charWidth + 8 + META_INLINE_WIDTH * scale <= wrapInner;
      captionBottom = beside
        ? Math.max(wrapLines * lineHeight, metaH)
        : wrapLines * lineHeight + CHILD_GAP + metaH;
    }
    const bottom = isVoice
      ? 0
      : caption
        ? CHILD_GAP + captionBottom
        : CHILD_GAP + metaH;
    return ROW_PADDING + paddingV + border + quoteH + quoteGap + mediaH + bottom + reactions;
  }
  const bottom = captionLines > 0
    ? CHILD_GAP + captionLines * lineHeight
    : isVoice ? 0 : CHILD_GAP + metaHeight;
  return ROW_PADDING + paddingV + border + quote + mediaH + bottom + reactions;
}
