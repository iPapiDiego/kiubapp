import type { Chat } from '../types/wa';

export interface ChatSelection {
  jid: string;
  name: string;
  kind: Chat['kind'];
  /** Indica si la conversación abierta pertenece a Archivados. */
  archived?: boolean;
}

/** Sección que originó un cambio de conversación; la lista ignora limpiezas ajenas. */
export type ConversationOrigin = 'list' | 'archived' | 'channels' | 'communities' | 'system';

export interface SelectConversationOptions { origin?: ConversationOrigin }

export interface PanelChangeMeta {
  /** La selección cambió por un intercambio atómico de los dos chats. */ swap?: boolean;
  /** Quién pidió el cambio; permite distinguir la limpieza de otra sección. */
  origin?: ConversationOrigin;
}
type Listener = (value: ChatSelection | null, meta?: PanelChangeMeta) => void;
type UnarchiveListener = (jid: string) => void;
type PanelSideListener = (side: PanelSide) => void;

/** Lado de cada panel de conversación (como máximo dos chats a la vez). */
export type PanelSide = 'left' | 'right';

/** Vista visible de la columna de chats: lista normal o Archivados. */
export type ChatPanelView = 'list' | 'archived';
type PanelViewListener = (view: ChatPanelView) => void;

const panels: Record<PanelSide, ChatSelection | null> = { left: null, right: null };
let active: PanelSide = 'left';
const listeners = new Set<Listener>();
const panelListeners: Record<PanelSide, Set<Listener>> = { left: new Set(), right: new Set() };
const activePanelListeners = new Set<PanelSideListener>();
const unarchiveListeners = new Set<UnarchiveListener>();
let panelView: ChatPanelView = 'list';
const panelViewListeners = new Set<PanelViewListener>();
const panelResetListeners = new Set<() => void>();

/** Muestra u oculta «Selecciona un chat» según haya algún panel abierto. */
function syncEmptyConversation(): void {
  if (typeof document === 'undefined' || typeof document.querySelector !== 'function') return;
  const empty = document.querySelector<HTMLElement>('#empty-conversation');
  if (empty) empty.hidden = Boolean(panels.left || panels.right);
}

function same(a: ChatSelection | null, b: ChatSelection | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.jid === b.jid &&
    a.name === b.name &&
    a.kind === b.kind &&
    Boolean(a.archived) === Boolean(b.archived)
  );
}

function notifyGlobal(value: ChatSelection | null, meta?: PanelChangeMeta): void {
  listeners.forEach((listener) => listener(value, meta));
}

const chatAliases = new Map<string, string>();
let knownListJids = new Set<string>();
let movingChat: string | null = null;

/** Relación real LID→número avisada por el sidecar (chat_remove + chat_upsert). */
export function recordChatMerge(fromJid: string, target: ChatSelection | string): void {
  if (!fromJid || fromJid === (typeof target === 'string' ? target : target.jid)) return;
  const toJid = typeof target === 'string' ? target : target.jid;
  if (!toJid) return;
  chatAliases.set(fromJid, toJid);
  for (const side of ['left', 'right'] as const) {
    const open = panels[side];
    if (!open || open.jid !== fromJid) continue;
    const other: PanelSide = side === 'left' ? 'right' : 'left';
    if (panels[other]?.jid === toJid) {
      closePanel(side);
      continue;
    }
    const next = typeof target === 'string'
      ? { ...open, jid: toJid }
      : {
          jid: toJid,
          name: target.name ?? open.name,
          kind: target.kind ?? open.kind,
          archived: target.archived ?? open.archived,
        };
    setPanelSelection(side, next);
  }
}

/** Destino real de una fusión LID→número, si el sidecar ya lo avisó. */
export function chatMergeTarget(jid: string): string | null {
  return chatAliases.get(jid) ?? null;
}

/** Actualiza nombre, tipo y archivado de los chats ya abiertos en su panel, sin activarlo. */
export function refreshOpenConversations(chats: readonly ChatSelection[]): void {
  for (const side of ['left', 'right'] as const) {
    const open = panels[side];
    if (!open) continue;
    const found = chats.find((chat) => chat.jid === open.jid);
    if (!found) continue;
    const next: ChatSelection = {
      jid: open.jid, name: found.name, kind: found.kind, archived: found.archived,
    };
    if (!same(open, next)) setPanelSelection(side, next);
  }
}

/** Durante closePanel('left') el chat derecho se está trasladando de panel. */
export function movingPanelChatJid(): string | null {
  return movingChat;
}

/** Hay un solo panel con conversación (o ninguno); con dos abiertos es false. */
export function singlePanelOpen(): boolean {
  return !(panels.left && panels.right);
}

function setPanelSelection(side: PanelSide, value: ChatSelection | null, meta?: PanelChangeMeta): void {
  const previous = panels[side];
  if (same(previous, value)) return;
  const previousCurrent = panels[active];
  panels[side] = value;
  panelListeners[side].forEach((listener) => listener(value, meta));
  if (side === active && !same(previousCurrent, panels[active])) {
    notifyGlobal(panels[active], meta);
  }
  syncEmptyConversation();
}

/** Selección compartida entre la lista de chats y el panel activo. */
export function selectConversation(
  value: ChatSelection | null,
  options?: SelectConversationOptions,
): void {
  const meta: PanelChangeMeta = { origin: options?.origin ?? 'system' };
  if (value) {
    const other: PanelSide = active === 'left' ? 'right' : 'left';
    const open = panels[other];
    if (open && open.jid === value.jid) {
      if (!same(open, value)) setPanelSelection(other, value, meta);
      activatePanelInternal(other, meta);
      return;
    }
  }
  setPanelSelection(active, value, meta);
}

export function currentConversation(): ChatSelection | null {
  return panels[active];
}

/** Indica si el panel activo ya tiene esa misma selección. */
export function isCurrentConversation(value: ChatSelection | null): boolean {
  return same(panels[active], value);
}

/** Panel que recibe los atajos, los avisos y el marcado de leído. */
export function activePanel(): PanelSide {
  return active;
}

function activatePanelInternal(side: PanelSide, meta?: PanelChangeMeta): void {
  if (active === side) return;
  const previous = panels[active];
  active = side;
  const next = panels[active];
  activePanelListeners.forEach((listener) => listener(side));
  if (!same(previous, next)) notifyGlobal(next, meta);
}

export function activatePanel(side: PanelSide): void {
  activatePanelInternal(side);
}

export function panelSelection(side: PanelSide): ChatSelection | null {
  return panels[side];
}

/** Selección abierta del chat indicado, en el panel que sea; null si no está abierto. */
export function selectionForChat(jid: string | null | undefined): ChatSelection | null {
  if (!jid) return null;
  if (panels.left?.jid === jid) return panels.left;
  if (panels.right?.jid === jid) return panels.right;
  return null;
}

/** Intercambia los dos chats y deja activo el que pasa a la izquierda. */
let panelSwapHandler: (() => boolean) | null = null;

/** Los controladores registran aquí el intercambio atómico de su estado. */
export function setPanelSwapHandler(handler: (() => boolean) | null): void {
  panelSwapHandler = handler;
}

export function swapPanels(): void {
  if (!panels.left && !panels.right) return;
  if (!panels.left && panels.right) {
    // Solo hay chat a la derecha: pasa a la izquierda conservando su estado vivo.
    const swapped = panelSwapHandler?.() === true;
    if (!swapped) {
      closePanel('left');
      return;
    }
    const previousCurrent = panels[active];
    const right = panels.right;
    panels.left = right;
    panels.right = null;
    active = 'left';
    const meta: PanelChangeMeta = { swap: true };
    panelListeners.left.forEach((listener) => listener(right, meta));
    panelListeners.right.forEach((listener) => listener(null, meta));
    activePanelListeners.forEach((listener) => listener('left'));
    if (!same(previousCurrent, panels.left)) notifyGlobal(panels.left);
    syncEmptyConversation();
    return;
  }
  if (!panels.right) return;
  const previousCurrent = panels[active];
  const left = panels.left!;
  const right = panels.right;
  panels.left = right;
  panels.right = left;
  active = 'left';
  // Primero se intercambia el estado vivo de ambos controladores, sin abrir ni
  // recargar: así nunca hay dos paneles con el mismo chat ni se limpia nada.
  const swapped = panelSwapHandler?.() === true;
  const meta: PanelChangeMeta | undefined = swapped ? { swap: true } : undefined;
  panelListeners.left.forEach((listener) => listener(right, meta));
  panelListeners.right.forEach((listener) => listener(left, meta));
  activePanelListeners.forEach((listener) => listener('left'));
  if (!same(previousCurrent, panels.left)) notifyGlobal(panels.left);
  syncEmptyConversation();
}

/** Abre el chat a la derecha (o enfoca el panel donde ya esté). */
export function openBeside(value: ChatSelection): void {
  for (const side of ['left', 'right'] as const) {
    const open = panels[side];
    if (open && open.jid === value.jid) {
      if (!same(open, value)) setPanelSelection(side, value);
      activatePanel(side);
      return;
    }
  }
  setPanelSelection('right', { ...value });
  activatePanel('right');
}

/** Cierra un panel; si se cierra el izquierdo, el chat derecho pasa a la izquierda. */
export function closePanel(side: PanelSide): void {
  const previousActive = active;
  const previousCurrent = panels[active];
  if (side === 'right') {
    const closed = panels.right;
    panels.right = null;
    active = 'left';
    if (closed) panelListeners.right.forEach((listener) => listener(null));
  } else {
    const moving = panels.right;
    const previousLeft = panels.left;
    panels.left = moving;
    panels.right = null;
    active = 'left';
    movingChat = moving?.jid ?? null;
    try {
      if (moving) panelListeners.right.forEach((listener) => listener(null));
      if (!same(previousLeft, moving)) panelListeners.left.forEach((listener) => listener(moving));
    } finally {
      movingChat = null;
    }
  }
  if (previousActive !== 'left') activePanelListeners.forEach((listener) => listener('left'));
  if (!same(previousCurrent, panels[active])) notifyGlobal(panels[active]);
  syncEmptyConversation();
}

/**
 * Reacciona a una lista que cambió: solo cierra o traslada paneles cuyo chat
 * ESTUVO en la lista y desapareció (borrado o LID fusionado en su número).
 */
export function reconcileOpenPanels(existingJids: readonly string[]): void {
  const existing = new Set(existingJids);
  const removed = new Set([...knownListJids].filter((jid) => !existing.has(jid)));
  knownListJids = existing;
  for (const side of ['right', 'left'] as const) {
    const open = panels[side];
    if (!open || existing.has(open.jid) || !removed.has(open.jid)) continue;
    const target = chatAliases.get(open.jid);
    const other: PanelSide = side === 'left' ? 'right' : 'left';
    if (target && target !== open.jid) {
      if (panels[other]?.jid === target) closePanel(side);
      else setPanelSelection(side, { ...open, jid: target });
    } else {
      closePanel(side);
    }
  }
}

/** Vacía ambos paneles (bloqueo y cambio de cuenta). */
export function resetConversationPanels(notify: boolean = false): void {
  const previousCurrent = panels[active];
  const previousLeft = panels.left;
  const previousRight = panels.right;
  panels.left = null;
  panels.right = null;
  active = 'left';
  knownListJids = new Set();
  chatAliases.clear();
  if (notify) {
    if (previousLeft) panelListeners.left.forEach((listener) => listener(null));
    if (previousRight) panelListeners.right.forEach((listener) => listener(null));
  }
  if (!same(previousCurrent, null)) notifyGlobal(null);
  panelResetListeners.forEach((listener) => listener());
  syncEmptyConversation();
}

/** Avisa cuando un bloqueo o cambio de cuenta vació ambos paneles sin avisar a los controladores. */
export function onPanelsReset(listener: () => void): () => void {
  panelResetListeners.add(listener);
  return () => {
    panelResetListeners.delete(listener);
  };
}

/** Avisa a los oyentes de un panel concreto cuando cambia su selección. */
export function onPanelChange(side: PanelSide, listener: Listener): () => void {
  panelListeners[side].add(listener);
  return () => {
    panelListeners[side].delete(listener);
  };
}

/** Avisa cuando cambia el panel activo. */
export function onActivePanelChange(listener: PanelSideListener): () => void {
  activePanelListeners.add(listener);
  return () => {
    activePanelListeners.delete(listener);
  };
}

export function onConversationChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Pide a la lista de chats desarchivar la conversación abierta. */
export function requestUnarchive(jid: string): void {
  unarchiveListeners.forEach((listener) => listener(jid));
}

export function onUnarchiveRequest(listener: UnarchiveListener): () => void {
  unarchiveListeners.add(listener);
  return () => {
    unarchiveListeners.delete(listener);
  };
}

/** Evento de búsqueda del chat; la interfaz iniciará la búsqueda del panel de ese jid. */
export const CHAT_SEARCH_EVENT = 'wa-chat-search';

export interface ChatSearchDetail { jid?: string }

/** Pide abrir la búsqueda; con jid, solo debe atenderla la conversación de ese chat. */
export function requestChatSearch(jid?: string | null): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<ChatSearchDetail>(CHAT_SEARCH_EVENT, jid ? { detail: { jid } } : undefined));
}

/** Indica si el aviso de búsqueda es para este chat; sin jid, vale para todos. */
export function chatSearchForChat(event: Event, jid?: string | null): boolean {
  const target = (event as CustomEvent<ChatSearchDetail | undefined>).detail?.jid;
  return !target || !jid || target === jid;
}

type MessageJumpListener = (messageId: string, jid?: string) => void;
const messageJumpListeners = new Map<MessageJumpListener, string | null>();

/** Pide saltar al mensaje; con jid, solo a los oyentes de ese chat. */
export function requestMessageJump(messageId: string, jid?: string | null): void {
  for (const [listener, chatJid] of messageJumpListeners) {
    if (jid && chatJid && chatJid !== jid) continue;
    listener(messageId, jid ?? undefined);
  }
}

export function onMessageJump(listener: MessageJumpListener, jid?: string | null): () => void {
  messageJumpListeners.set(listener, jid ?? null);
  return () => {
    messageJumpListeners.delete(listener);
  };
}

/** Vista actual de la columna de chats (compartida entre la barra lateral y la lista). */
export function chatPanelView(): ChatPanelView {
  return panelView;
}

/** Cambia la lista visible entre lista normal y Archivados; ignora repetidos. */
export function setChatPanelView(view: ChatPanelView): void {
  if (panelView === view) return;
  panelView = view;
  panelViewListeners.forEach((listener) => listener(view));
}

export function onChatPanelViewChange(listener: PanelViewListener): () => void {
  panelViewListeners.add(listener);
  return () => {
    panelViewListeners.delete(listener);
  };
}
