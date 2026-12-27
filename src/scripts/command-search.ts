import type { IconName } from '../lib/icons';
import type { Chat } from '../types/wa';
import { normalizeSearch } from './chats-logic';
import type { PaletteCommand } from './command-registry';

/** Tipo de resultado que pinta la paleta. */
export type PaletteKind = 'chat' | 'section' | 'setting' | 'action';

/** Origen de un chat dentro de la búsqueda de la paleta. */
export type ChatCandidateGroup = 'chats' | 'archived' | 'channels' | 'communities' | 'contacts';

export interface PaletteChatCandidate {
  chat: Chat;
  group: ChatCandidateGroup;
}

export interface PaletteResult {
  /** Identificador estable usado como clave de cada resultado. */
  id: string;
  kind: PaletteKind;
  title: string;
  subtitle: string;
  /** Tipo real que se muestra a la derecha (Comunidad, Canal, Contacto, Chat…). */
  typeLabel?: string;
  icon?: IconName;
  chat?: Chat;
  command?: PaletteCommand;
}

export interface IndexedChat {
  candidate: PaletteChatCandidate;
  titleKey: string;
  metaKey: string;
  order: number;
}

export interface IndexedCommand {
  command: PaletteCommand;
  titleKey: string;
  metaKey: string;
  order: number;
}

/** Índice precalculado: teclear solo compara texto ya normalizado. */
export interface CommandSearchIndex {
  chats: IndexedChat[];
  recent: IndexedChat[];
  commands: IndexedCommand[];
}

export const EMPTY_SEARCH_INDEX: CommandSearchIndex = { chats: [], recent: [], commands: [] };
export const DEFAULT_RECENT_LIMIT = 8;
export const DEFAULT_RESULT_LIMIT = 60;
export const DEFAULT_CHAT_LIMIT = 20;

const GROUP_KEYWORDS: Record<ChatCandidateGroup, string> = {
  chats: 'chat chats conversacion conversaciones directo grupo grupos',
  archived: 'archivado archivados archivo',
  channels: 'canal canales canal difusion',
  communities: 'comunidad comunidades grupo grupos',
  contacts: 'contacto contactos persona personas',
};

const KIND_KEYWORDS: Record<PaletteCommand['group'], string> = {
  section: 'seccion secciones navegar ir',
  setting: 'ajuste ajustes configuracion',
  action: 'accion acciones hacer',
};

const DEFAULT_SUBTITLE: Record<PaletteCommand['group'], string> = {
  section: 'Sección',
  setting: 'Ajustes',
  action: 'Acción',
};

/** Texto secundario que explica de dónde sale un chat. */
export function chatContextLabel(candidate: PaletteChatCandidate): string {
  const { chat, group } = candidate;
  const kind =
    chat.kind === 'group'
      ? 'Grupo'
      : chat.kind === 'channel'
        ? 'Canal'
        : chat.kind === 'broadcast'
          ? 'Difusión'
          : 'Chat';
  if (group === 'archived') return kind === 'Chat' ? 'Archivado' : `Archivado · ${kind}`;
  if (group === 'channels') return 'Canal';
  if (group === 'communities') return 'Comunidad';
  if (group === 'contacts') return 'Contacto';
  return kind;
}

/** Tipo real del resultado de chat para la etiqueta derecha de la paleta. */
export function chatTypeLabel(candidate: PaletteChatCandidate): string {
  const { chat, group } = candidate;
  if (group === 'communities') return 'Comunidad';
  if (group === 'channels') return 'Canal';
  if (group === 'contacts') return 'Contacto';
  if (chat.kind === 'group') return 'Grupo';
  if (chat.kind === 'channel') return 'Canal';
  if (chat.kind === 'broadcast') return 'Difusión';
  return 'Chat';
}

const COMMAND_TYPE_LABEL: Record<Exclude<PaletteKind, 'chat'>, string> = {
  section: 'Sección',
  setting: 'Ajuste',
  action: 'Acción',
};

/** Etiqueta de la derecha: tipo real del chat o tipo de comando. */
export function paletteTypeLabel(result: PaletteResult): string {
  if (result.kind === 'chat') return result.typeLabel ?? 'Chat';
  return COMMAND_TYPE_LABEL[result.kind];
}

/** Texto de debajo del título; nunca repite la etiqueta de la derecha. */
export function paletteSubtitle(result: PaletteResult): string {
  if (!result.subtitle || result.subtitle === paletteTypeLabel(result)) return '';
  return result.subtitle;
}

function chatIcon(candidate: PaletteChatCandidate): IconName {
  if (candidate.group === 'archived') return 'archive';
  if (candidate.group === 'channels') return 'campaign';
  if (candidate.group === 'communities') return 'groups';
  if (candidate.group === 'contacts') return 'person';
  if (candidate.chat.kind === 'group') return 'groups';
  if (candidate.chat.kind === 'channel' || candidate.chat.kind === 'broadcast') return 'campaign';
  return 'chat';
}

function chatTitle(chat: Chat): string {
  const name = chat.name?.trim();
  return name || 'Chat sin nombre';
}

/** Normaliza y separa las claves de búsqueda de chats y comandos una sola vez. */
export function buildSearchIndex(
  commands: readonly PaletteCommand[],
  chats: readonly PaletteChatCandidate[],
): CommandSearchIndex {
  const indexedChats: IndexedChat[] = chats.map((candidate, order) => ({
    candidate,
    titleKey: normalizeSearch(candidate.chat.name ?? ''),
    metaKey: normalizeSearch(`${chatContextLabel(candidate)} ${GROUP_KEYWORDS[candidate.group]}`),
    order,
  }));
  const recent = indexedChats.filter((entry) => entry.candidate.group === 'chats');
  const indexedCommands: IndexedCommand[] = commands.map((command, order) => ({
    command,
    titleKey: normalizeSearch(command.title),
    metaKey: normalizeSearch(
      `${command.subtitle ?? ''} ${command.keywords?.join(' ') ?? ''} ${KIND_KEYWORDS[command.group]}`,
    ),
    order,
  }));
  return { chats: indexedChats, recent, commands: indexedCommands };
}

interface MatchDetail {
  score: number;
  /** La coincidencia viene del título o nombre, no solo de metadatos. */
  titleMatch: boolean;
}

/** Puntuación y origen de una coincidencia; null si falta algún término. */
function matchEntry(
  titleKey: string,
  metaKey: string,
  query: string,
  tokens: readonly string[],
): MatchDetail | null {
  if (titleKey === query) return { score: 1000, titleMatch: true };
  if (titleKey.startsWith(query)) return { score: 850, titleMatch: true };
  if (titleKey.includes(` ${query}`)) return { score: 720, titleMatch: true };
  if (titleKey.includes(query)) return { score: 620, titleMatch: true };
  if (metaKey.includes(query)) return { score: 450, titleMatch: false };
  if (tokens.length < 2) return null;
  const haystack = `${titleKey} ${metaKey}`;
  let inTitle = 0;
  for (const token of tokens) {
    if (!haystack.includes(token)) return null;
    if (titleKey.includes(token)) inTitle += 1;
  }
  return { score: 240 + inTitle * 25, titleMatch: inTitle > 0 };
}

interface Scored<T> {
  entry: T;
  score: number;
  order: number;
}

function sortScored<T>(items: Scored<T>[]): Scored<T>[] {
  return items.sort((a, b) => b.score - a.score || a.order - b.order);
}

function chatResult(entry: IndexedChat): PaletteResult {
  const { candidate } = entry;
  return {
    id: `chat:${candidate.chat.jid}`,
    kind: 'chat',
    title: chatTitle(candidate.chat),
    subtitle: chatContextLabel(candidate),
    typeLabel: chatTypeLabel(candidate),
    icon: chatIcon(candidate),
    chat: candidate.chat,
  };
}

function commandResult(entry: IndexedCommand): PaletteResult {
  const { command } = entry;
  return {
    id: `command:${command.id}`,
    kind: command.group,
    title: command.title,
    subtitle: command.subtitle ?? DEFAULT_SUBTITLE[command.group],
    icon: command.icon,
    command,
  };
}

export interface SearchOptions {
  recentLimit?: number;
  resultLimit?: number;
  chatLimit?: number;
}

/**
 * Busca sin distinguir mayúsculas ni tildes. Con la consulta vacía devuelve los
 * chats recientes; si no, chats primero y luego secciones, ajustes y acciones.
 */
export function searchCommands(
  index: CommandSearchIndex,
  query: string,
  options: SearchOptions = {},
): PaletteResult[] {
  const normalized = normalizeSearch(query);
  const recentLimit = Math.max(0, options.recentLimit ?? DEFAULT_RECENT_LIMIT);
  if (!normalized) {
    return index.recent.slice(0, recentLimit).map(chatResult);
  }
  const resultLimit = Math.max(1, options.resultLimit ?? DEFAULT_RESULT_LIMIT);
  const chatLimit = Math.max(1, options.chatLimit ?? DEFAULT_CHAT_LIMIT);
  const tokens = normalized.split(' ').filter(Boolean);
  const namedChats: Scored<IndexedChat>[] = [];
  const metaChats: Scored<IndexedChat>[] = [];
  for (const entry of index.chats) {
    const match = matchEntry(entry.titleKey, entry.metaKey, normalized, tokens);
    if (!match) continue;
    const scored = { entry, score: match.score, order: entry.order };
    if (match.titleMatch) namedChats.push(scored);
    else metaChats.push(scored);
  }
  type CommandGroupKey = PaletteCommand['group'];
  const titleGroups: Record<CommandGroupKey, Scored<IndexedCommand>[]> = {
    section: [],
    setting: [],
    action: [],
  };
  const metaGroups: Record<CommandGroupKey, Scored<IndexedCommand>[]> = {
    section: [],
    setting: [],
    action: [],
  };
  for (const entry of index.commands) {
    const { command } = entry;
    if (command.available && !command.available()) continue;
    const match = matchEntry(entry.titleKey, entry.metaKey, normalized, tokens);
    if (!match) continue;
    const scored = { entry, score: match.score, order: entry.order };
    (match.titleMatch ? titleGroups : metaGroups)[command.group].push(scored);
  }
  sortScored(namedChats);
  sortScored(metaChats);
  for (const group of ['section', 'setting', 'action'] as const) {
    sortScored(titleGroups[group]);
    sortScored(metaGroups[group]);
  }
  const namedResults = namedChats.slice(0, chatLimit);
  const remainingChats = Math.max(0, chatLimit - namedResults.length);
  const results: PaletteResult[] = [
    ...namedResults.map(({ entry }) => chatResult(entry)),
    ...titleGroups.section.map(({ entry }) => commandResult(entry)),
    ...titleGroups.setting.map(({ entry }) => commandResult(entry)),
    ...titleGroups.action.map(({ entry }) => commandResult(entry)),
    ...metaChats.slice(0, remainingChats).map(({ entry }) => chatResult(entry)),
    ...metaGroups.section.map(({ entry }) => commandResult(entry)),
    ...metaGroups.setting.map(({ entry }) => commandResult(entry)),
    ...metaGroups.action.map(({ entry }) => commandResult(entry)),
  ];
  return results.slice(0, resultLimit);
}
