export interface RichTextNode {
  type: 'text' | 'link';
  text: string;
  href?: string;
  bold?: boolean;
  italic?: boolean;
  strike?: boolean;
  mono?: boolean;
}

type Mark = 'bold' | 'italic' | 'strike' | 'mono';
type Marks = Partial<Record<Mark, boolean>>;

const MARKERS: Record<string, Mark> = {
  '*': 'bold',
  _: 'italic',
  '~': 'strike',
  '`': 'mono',
};
const LINK_RE = /https?:\/\/[^\s<>"'`]+/gi;
const MAX_DEPTH = 6;

function isWordChar(value: string | undefined): boolean {
  return value !== undefined && /[A-Za-z0-9]/.test(value);
}

function findClosing(input: string, marker: string, from: number): number {
  let index = input.indexOf(marker, from);
  while (index > from) {
    if (!isWordChar(input[index + 1])) return index;
    index = input.indexOf(marker, index + 1);
  }
  return -1;
}

function parseStyled(
  input: string,
  marks: Marks,
  depth: number,
  out: RichTextNode[],
): void {
  let buffer = '';
  const flush = () => {
    if (buffer) out.push({ type: 'text', text: buffer, ...marks });
    buffer = '';
  };
  let i = 0;
  while (i < input.length) {
    const char = input[i] ?? '';
    const mark = MARKERS[char];
    if (mark && depth < MAX_DEPTH && !isWordChar(input[i - 1])) {
      const close = findClosing(input, char, i + 1);
      const inner = close > i + 1 ? input.slice(i + 1, close) : '';
      if (inner && !/^\s|\s$/.test(inner)) {
        flush();
        parseStyled(inner, { ...marks, [mark]: true }, depth + 1, out);
        i = close + 1;
        continue;
      }
    }
    buffer += char;
    i += 1;
  }
  flush();
}

function linkify(nodes: readonly RichTextNode[]): RichTextNode[] {
  const out: RichTextNode[] = [];
  for (const node of nodes) {
    if (node.type !== 'text') {
      out.push(node);
      continue;
    }
    let cursor = 0;
    let match: RegExpExecArray | null;
    LINK_RE.lastIndex = 0;
    while ((match = LINK_RE.exec(node.text)) !== null) {
      const raw = match[0];
      const start = match.index;
      if (start > cursor) {
        out.push({ ...node, type: 'text', text: node.text.slice(cursor, start) });
      }
      const trimmed = raw.replace(/[.,;:!?)\]]+$/, '');
      out.push({ ...node, type: 'link', text: trimmed, href: trimmed });
      if (trimmed.length < raw.length) {
        out.push({ ...node, type: 'text', text: raw.slice(trimmed.length) });
      }
      cursor = start + raw.length;
    }
    if (cursor < node.text.length) {
      out.push({ ...node, type: 'text', text: node.text.slice(cursor) });
    }
  }
  return out;
}

/** Parsea marcas de WhatsApp y enlaces http(s) a nodos seguros, sin HTML. */
export function parseRichText(input: string): RichTextNode[] {
  if (!input) return [];
  const styled: RichTextNode[] = [];
  parseStyled(input, {}, 0, styled);
  return linkify(styled);
}

/** Devuelve un href seguro solo si usa http o https. */
export function safeHref(url: string): string | null {
  const value = url.trim();
  return /^https?:\/\/[^\s]+$/i.test(value) ? value : null;
}
