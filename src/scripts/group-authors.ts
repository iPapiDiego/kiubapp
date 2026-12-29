import type { ChatPresenceState, Message, TypingPerson } from '../types/wa';
import type { ScrollAnchor } from './conversation-logic';
import type { ConversationRow } from './conversation-rows';

/** Autor de una fila de grupo: la primera de su serie lleva nombre y foto. */
export type AuthorPlace = 'first' | 'next';

export const AUTHOR_COLOR_COUNT = 6;
/** Alto de la línea del nombre (sin escala) y el hueco que la separa. */
export const AUTHOR_LINE_HEIGHT = 16;
export const AUTHOR_GAP = 4;
/** Sangría que ocupa la foto a la izquierda de la burbuja. */
export const AUTHOR_INDENT = 36;
const UNKNOWN_NAME = 'Contacto sin nombre';

export function showsAuthor(
  message: Pick<Message, 'chat_jid' | 'from_me'> & { kind?: Message['kind'] },
): boolean {
  return message.kind !== 'system' && !message.from_me && message.chat_jid.endsWith('@g.us');
}

/** Marca el principio de cada serie; un mensaje propio, otro día o una llamada la cortan. */
export function markAuthors(rows: ConversationRow[]): ConversationRow[] {
  let previous = '';
  for (const row of rows) {
    if (row.kind !== 'message') {
      if (row.kind !== 'typing') previous = '';
      continue;
    }
    if (!showsAuthor(row.message)) {
      previous = '';
      continue;
    }
    row.author = row.message.sender_jid === previous ? 'next' : 'first';
    previous = row.message.sender_jid;
  }
  return rows;
}

/** Color fijo por persona, derivado de su JID. */
export function authorColorIndex(jid: string): number {
  let hash = 2166136261;
  for (let i = 0; i < jid.length; i += 1) {
    hash = Math.imul(hash ^ jid.charCodeAt(i), 16777619);
  }
  return (hash >>> 0) % AUTHOR_COLOR_COUNT;
}

function formatPhone(digits: string): string {
  const groups: string[] = [];
  let end = digits.length;
  while (end > 4) {
    groups.unshift(digits.slice(end - 3, end));
    end -= 3;
  }
  groups.unshift(digits.slice(0, end));
  return `+${groups.join(' ')}`;
}

/** Nombre guardado; sin él, el número si el JID es de teléfono. Un LID nunca es un número. */
export function authorName(message: Pick<Message, 'sender_jid' | 'sender_name'>): string {
  const [user = '', server = ''] = message.sender_jid.split('@');
  const saved = message.sender_name.trim();
  const isLidNumber = server === 'lid' && saved.replace(/\D/g, '') === user;
  if (saved && !isLidNumber) return saved;
  return server === 's.whatsapp.net' && /^\d{5,}$/.test(user) ? formatPhone(user) : UNKNOWN_NAME;
}

function shortName(name: string): string {
  const clean = name.trim();
  if (!clean || clean === UNKNOWN_NAME) return 'Alguien';
  return clean.startsWith('+') ? clean : clean.split(/\s+/)[0]!;
}

/** «Ana está escribiendo…», «Ana y Luis están…», «3 personas están…». */
export function typingText(people: readonly TypingPerson[]): string {
  const [first, second] = people;
  if (people.length > 2) return `${people.length} personas están escribiendo…`;
  if (first && second) return `${shortName(first.name)} y ${shortName(second.name)} están escribiendo…`;
  return `${first ? shortName(first.name) : 'Alguien'} está escribiendo…`;
}

/** Al llegar su mensaje solo se quita a esa persona; en chats de dos se apaga todo. */
export function presenceAfterMessage(presence: ChatPresenceState, senderJid: string): ChatPresenceState {
  if (!presence.typing_by) return { ...presence, typing: false };
  const typingBy = presence.typing_by.filter((person) => person.jid !== senderJid);
  return { ...presence, typing: typingBy.length > 0, typing_by: typingBy };
}

/**
 * La fila de mensaje más antigua puede perder el nombre al cargar anteriores;
 * si tocaba anclarse a ella, se ancla a la siguiente para que nada salte.
 */
export function stableAnchor(
  rows: readonly ConversationRow[],
  offsets: readonly number[],
  scrollTop: number,
  anchor: ScrollAnchor | null,
): ScrollAnchor | null {
  if (!anchor) return null;
  const oldest = rows.findIndex((row) => row.kind === 'message');
  const current = rows[oldest];
  const next = rows[oldest + 1];
  if (!next || current?.kind !== 'message' || current.author !== 'first') return anchor;
  const index = rows.findIndex((row) => row.key === anchor.key);
  if (index < 0 || index > oldest) return anchor;
  return { key: next.key, offset: (offsets[oldest + 1] ?? 0) - scrollTop };
}

/** Clave de la altura medida: cambia si la fila gana o pierde el nombre. */
export function measureKey(row: ConversationRow): string {
  return row.kind === 'message' && row.author === 'first' ? `${row.key}#author` : row.key;
}
