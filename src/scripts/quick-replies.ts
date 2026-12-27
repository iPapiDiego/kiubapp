/**
 * Reglas puras de las frases rápidas: validación, filtro, atajo `/` y
 * sustitución de {nombre}, {fecha} y {hora}. Sin Svelte, Tauri ni DOM.
 */
import type { QuickReply } from '../types/quick-replies';

export const MAX_QUICK_REPLIES = 200;
export const MAX_QUICK_REPLY_SHORTCUT = 32;
export const MAX_QUICK_REPLY_TEXT = 4000;
/** Mismo texto y tope que Go/Rust: la lista JSON no puede superar 700 KiB. */
export const QUICK_REPLY_FULL_MESSAGE = 'No queda espacio para más frases. Borra o acorta alguna.';

const SHORTCUT_PATTERN = /^[\p{L}\p{N}_-]{1,32}$/u;
const QUERY_PATTERN = /^[\p{L}\p{N}_-]+$/u;

export interface QuickReplyQuery {
  /** Posición de la barra que abre la lista. */
  start: number;
  query: string;
}

export interface QuickReplyContext {
  /** Nombre del contacto o del grupo; vacío si solo es un número. */
  name: string;
  now?: Date;
}

/** Texto sin tildes ni mayúsculas para comparar y buscar. */
export function foldQuickText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** Quita espacios de los extremos y una barra inicial si se pegó «/atajo». */
export function normalizeQuickShortcut(value: string): string {
  return value.trim().replace(/^\/+/, '').trim();
}

/** Atajo visible tal como se escribe en el cuadro: siempre con barra. */
export function quickReplySlash(shortcut: string): string {
  return `/${shortcut}`;
}

/** De 1 a 32 letras, números, guion o guion bajo; sin barra ni espacios. */
export function isValidQuickShortcut(value: string): boolean {
  return typeof value === 'string' && SHORTCUT_PATTERN.test(value);
}

/** Texto no vacío de hasta 4.000 caracteres (puntos de código, como el sidecar). */
export function isValidQuickReplyText(value: string): boolean {
  return typeof value === 'string' && value.trim().length > 0 && Array.from(value).length <= MAX_QUICK_REPLY_TEXT;
}

/** Indica si otro frase ya usa ese atajo, sin distinguir mayúsculas ni tildes. */
export function hasQuickReplyShortcut(
  items: readonly QuickReply[],
  shortcut: string,
  exceptId?: string | null,
): boolean {
  const needle = foldQuickText(shortcut);
  return items.some((item) => item.id !== exceptId && foldQuickText(item.shortcut) === needle);
}

/**
 * Busca `/consulta` al principio del cuadro o tras un espacio. Una barra
 * dentro de una palabra, URL, fecha o ruta no coincide.
 */
export function findQuickReplyQuery(text: string, caret: number): QuickReplyQuery | null {
  if (typeof text !== 'string' || caret < 0 || caret > text.length) return null;
  const before = text.slice(0, caret);
  const match = /(^|\s)\/([^\s/]*)$/.exec(before);
  if (!match) return null;
  const prefix = match[1] ?? '';
  const query = match[2] ?? '';
  if (query.length > 64) return null;
  if (query.length > 0 && !QUERY_PATTERN.test(query)) return null;
  return { start: before.length - match[0].length + prefix.length, query };
}

/** Filtra por atajo o por texto sin distinguir mayúsculas ni tildes; conserva el orden. */
export function filterQuickReplies(items: readonly QuickReply[], query: string): QuickReply[] {
  const needle = foldQuickText(query.trim());
  if (!needle) return [...items];
  return items.filter(
    (item) => foldQuickText(item.shortcut).includes(needle) || foldQuickText(item.text).includes(needle),
  );
}

/** Mueve el índice activo de la lista con vueltas. */
export function moveQuickReplyIndex(current: number, delta: number, count: number): number {
  if (count <= 0) return -1;
  if (current < 0) return delta > 0 ? 0 : count - 1;
  return ((current + delta) % count + count) % count;
}

/** Un nombre que solo contiene un número o teléfono no se muestra. */
export function quickReplyName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return '';
  return /^[+\d\s().-]+$/.test(trimmed) ? '' : trimmed;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

export function formatQuickReplyDate(date: Date): string {
  return `${pad2(date.getDate())}/${pad2(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export function formatQuickReplyTime(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

/** Sustituye las variables de la frase en una sola pasada y devuelve el texto listo para insertar. */
export function renderQuickReplyText(template: string, context: QuickReplyContext): string {
  const now = context.now ?? new Date();
  const name = quickReplyName(context.name);
  const date = formatQuickReplyDate(now);
  const time = formatQuickReplyTime(now);
  const pattern = /\{(nombre|fecha|hora)\}/g;
  let out = '';
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(template)) !== null) {
    out += template.slice(last, match.index);
    const end = match.index + match[0].length;
    const key = match[1];
    if (key === 'fecha') {
      out += date;
    } else if (key === 'hora') {
      out += time;
    } else if (name) {
      out += name;
    } else {
      // Solo se limpia el espacio o separador pegado a un {nombre} que quedó vacío.
      const rest = template.slice(end);
      const trailing = /[ \t]*$/.exec(out)?.[0] ?? '';
      const base = out.slice(0, out.length - trailing.length);
      const leading = /^[ \t]*/.exec(rest)?.[0] ?? '';
      const afterSpaces = rest.slice(leading.length);
      const next = afterSpaces[0];
      const atLineStart = base === '' || base.endsWith('\n') || base.endsWith('\r');
      if (atLineStart) {
        out = base;
        let skip = leading.length;
        if (next === ',' || next === ';' || next === ':') {
          skip += 1;
          skip += /^[ \t]*/.exec(rest.slice(skip))?.[0]?.length ?? 0;
        }
        last = end + skip;
        continue;
      }
      const atLineEnd = afterSpaces === '' || next === '\n' || next === '\r';
      const nextPunctuation = next !== undefined && /[,.;:!?]/.test(next);
      if (atLineEnd || nextPunctuation) {
        out = base.replace(/[ \t]*[,;:]$/, '');
        last = end + leading.length;
        continue;
      }
      out = leading.length > 0 ? base : base + trailing;
      last = end;
      continue;
    }
    last = end;
  }
  out += template.slice(last);
  return out;
}
