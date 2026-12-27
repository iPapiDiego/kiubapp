import type { AppPlatform } from '../types';
import type { Chat } from '../types/wa';
import { SEARCH_DEBOUNCE_MS } from './chats-logic';
import { listCommands, subscribeCommands } from './command-registry';
import {
  buildSearchIndex,
  EMPTY_SEARCH_INDEX,
  searchCommands,
  type CommandSearchIndex,
  type PaletteChatCandidate,
  type PaletteResult,
} from './command-search';
import { canOpenPalette, openChatBesideFromPalette } from './command-palette-trigger';

export interface PaletteChatStore {
  readonly activeChats: readonly Chat[];
  readonly channelChats: readonly Chat[];
  readonly communityChats: readonly Chat[];
  readonly archivedChats: readonly Chat[];
}

export interface FocusTarget {
  focus(options?: { preventScroll?: boolean }): void;
  isConnected?: boolean;
}

export interface PaletteDialogLike {
  open: boolean;
  showModal(): void;
  close(): void;
}

export interface PaletteInputLike {
  focus(options?: { preventScroll?: boolean }): void;
}

export interface CommandPaletteDeps {
  store: PaletteChatStore;
  platform: AppPlatform;
  document?: Document;
  getDialog?: () => PaletteDialogLike | null;
  getInput?: () => PaletteInputLike | null;
  openChat?: (chat: Chat) => void | Promise<void>;
  /** Búsqueda local sin estado para contactos que no están en las listas. */
  findContacts?: (text: string) => Promise<Chat[]>;
  recentLimit?: number;
  resultLimit?: number;
  chatLimit?: number;
  contactSearchDelayMs?: number;
}

export interface PaletteKeyEvent {
  key: string;
  keyCode?: number;
  isComposing?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  preventDefault?: () => void;
  stopPropagation?: () => void;
}

/** Reúne las listas ya cargadas y los contactos propios de la paleta sin duplicar. */
export function collectChatCandidates(
  store: PaletteChatStore,
  contacts: readonly Chat[] = [],
): PaletteChatCandidate[] {
  const seen = new Set<string>();
  const candidates: PaletteChatCandidate[] = [];
  const add = (chats: readonly Chat[], group: PaletteChatCandidate['group']): void => {
    for (const chat of chats) {
      if (!chat || typeof chat.jid !== 'string' || seen.has(chat.jid)) continue;
      seen.add(chat.jid);
      candidates.push({ chat, group });
    }
  };
  add(store.activeChats, 'chats');
  add(store.channelChats, 'channels');
  add(store.communityChats, 'communities');
  add(store.archivedChats, 'archived');
  add(contacts, 'contacts');
  return candidates;
}

/**
 * Estado y teclado de la paleta. El índice se construye al abrir; teclear solo
 * busca sobre claves normalizadas. Sin efectos que lean y escriban el mismo estado.
 */
export function createCommandPalette(deps: CommandPaletteDeps) {
  const doc = deps.document ?? (typeof document !== 'undefined' ? document : undefined);
  let open = $state(false);
  let query = $state('');
  let activeId = $state<string | null>(null);
  let contacts = $state<Chat[]>([]);
  let registryRevision = $state(0);
  let dataRevision = $state(0);
  let contactRequest = 0;
  let contactTimer: ReturnType<typeof setTimeout> | undefined;
  let opener: FocusTarget | null = null;
  let disposed = false;
  const findContacts = deps.findContacts ?? (() => Promise.resolve<Chat[]>([]));

  const unsubscribeRegistry = subscribeCommands(() => {
    if (!disposed) registryRevision += 1;
  });

  const commands = $derived.by(() => {
    if (registryRevision < 0) return [];
    return listCommands();
  });
  const candidates = $derived.by(() => {
    if (!open) return [] as PaletteChatCandidate[];
    if (dataRevision < 0) return [] as PaletteChatCandidate[];
    const ownContacts = contacts;
    return collectChatCandidates(deps.store, ownContacts);
  });
  const index: CommandSearchIndex = $derived.by(() =>
    open ? buildSearchIndex(commands, candidates) : EMPTY_SEARCH_INDEX,
  );
  const results: PaletteResult[] = $derived(
    searchCommands(index, query, {
      recentLimit: deps.recentLimit,
      resultLimit: deps.resultLimit,
      chatLimit: deps.chatLimit,
    }),
  );
  const activeEntry = $derived.by(() => {
    if (results.length === 0) return null;
    if (activeId !== null) {
      const index = results.findIndex((result) => result.id === activeId);
      if (index >= 0) return { index, id: activeId };
    }
    const first = results[0]!;
    return { index: 0, id: first.id };
  });
  const active = $derived(activeEntry ? activeEntry.index : -1);
  const activeResult = $derived(activeEntry ? (results[activeEntry.index] ?? null) : null);

  function clearContactTimer(): void {
    if (contactTimer !== undefined) {
      clearTimeout(contactTimer);
      contactTimer = undefined;
    }
  }

  function refreshChats(): void {
    dataRevision += 1;
  }

  /** Vacía solo los contactos propios de la paleta y descarta respuestas tardías. */
  function clearContacts(): void {
    contactRequest += 1;
    clearContactTimer();
    contacts = [];
  }

  /** Lanza la búsqueda local de contactos en su propio estado, sin tocar la lista. */
  function requestContacts(): void {
    contactRequest += 1;
    const request = contactRequest;
    clearContactTimer();
    contacts = [];
    const needle = query.trim();
    if (!needle) return;
    const run = (): void => {
      contactTimer = undefined;
      if (!open || disposed || request !== contactRequest) return;
      let pending: Promise<Chat[]>;
      try {
        pending = Promise.resolve(findContacts(needle));
      } catch {
        return;
      }
      void pending
        .then((found) => {
          if (!open || disposed || request !== contactRequest) return;
          contacts = Array.isArray(found) ? found : [];
        })
        .catch(() => {
          if (!open || disposed || request !== contactRequest) return;
          contacts = [];
        });
    };
    const delay = deps.contactSearchDelayMs ?? SEARCH_DEBOUNCE_MS;
    if (delay <= 0) run();
    else contactTimer = setTimeout(run, delay);
  }

  function openPalette(): boolean {
    if (disposed) return false;
    if (open) return true;
    if (!canOpenPalette(doc)) return false;
    const current = doc?.activeElement as unknown;
    const candidate = current as Partial<FocusTarget> | null;
    opener = candidate && typeof candidate.focus === 'function' ? (candidate as FocusTarget) : null;
    open = true;
    query = '';
    activeId = null;
    clearContacts();
    const dialog = deps.getDialog?.();
    if (dialog && !dialog.open) {
      try {
        dialog.showModal();
      } catch {
        // Sin showModal la paleta sigue montada y se puede cerrar con Esc.
      }
    }
    deps.getInput?.()?.focus({ preventScroll: true });
    return true;
  }

  function closePalette(restoreFocus = true): void {
    if (!open) return;
    open = false;
    query = '';
    activeId = null;
    clearContacts();
    const dialog = deps.getDialog?.();
    if (dialog?.open) {
      try {
        dialog.close();
      } catch {
        // El diálogo ya estaba cerrado.
      }
    }
    const target = opener;
    opener = null;
    if (restoreFocus && target && target.isConnected !== false && typeof target.focus === 'function') {
      target.focus({ preventScroll: true });
    }
  }

  function toggle(): boolean {
    if (open) {
      closePalette(true);
      return true;
    }
    return openPalette();
  }

  /** El bloqueo vacía los contactos propios y cierra la paleta si estaba abierta. */
  function handleLock(): void {
    clearContacts();
    closePalette(false);
  }

  /** Un cambio de cuenta descarta los contactos y cualquier búsqueda en curso. */
  function handleAccountReset(): void {
    clearContacts();
    closePalette(false);
  }

  function setQuery(value: string): void {
    if (!open || query === value) return;
    query = value;
    activeId = null;
    requestContacts();
  }

  function setActiveId(id: string | null): void {
    if (id !== null && results.some((result) => result.id === id)) activeId = id;
    else activeId = null;
  }

  function setActiveIndex(index: number): void {
    const count = results.length;
    if (count === 0) {
      activeId = null;
      return;
    }
    const value = Number.isFinite(index) ? Math.trunc(index) : 0;
    const clamped = Math.min(Math.max(value, 0), count - 1);
    activeId = results[clamped]?.id ?? null;
  }

  function runResult(result: PaletteResult): boolean {
    closePalette(true);
    try {
      if (result.chat) {
        const pending = deps.openChat?.(result.chat);
        if (pending && typeof (pending as Promise<unknown>).then === 'function') {
          void Promise.resolve(pending).catch(() => {});
        }
      } else if (result.command) {
        const pending = result.command.run();
        if (pending && typeof (pending as Promise<unknown>).then === 'function') {
          void Promise.resolve(pending).catch(() => {});
        }
      }
    } catch {
      // Un fallo de la acción no debe dejar la paleta abierta ni bloquear la UI.
    }
    return true;
  }

  function activate(index = active): boolean {
    const result = results[index] ?? null;
    if (!result) return false;
    return runResult(result);
  }

  function activateById(id: string): boolean {
    const result = results.find((item) => item.id === id) ?? null;
    if (!result) return false;
    return runResult(result);
  }

  function handleKeydown(event: PaletteKeyEvent): boolean {
    if (!open) return false;
    if (event.isComposing || event.keyCode === 229) return false;
    const key = event.key;
    if ((event.altKey || event.ctrlKey || event.metaKey) && key !== 'Escape') {
      if (key === 'Enter' && !event.altKey && !event.shiftKey) {
        const picked = activeResult;
        if (picked?.chat && openChatBesideFromPalette(picked.chat, event, deps.platform)) {
          closePalette(true);
          event.preventDefault?.();
          event.stopPropagation?.();
          return true;
        }
      }
      return false;
    }
    const count = results.length;
    let handled = false;
    if (key === 'Escape' || key === 'Tab') {
      const presentation = doc?.documentElement;
      const presentationOn = typeof presentation?.getAttribute === 'function'
        && presentation.getAttribute('data-presentation') === 'on';
      if (key === 'Tab' && presentationOn) return false;
      closePalette(true);
      handled = true;
    } else if (key === 'ArrowDown') {
      if (count > 0) {
        setActiveIndex(active + 1 >= count ? 0 : active + 1);
        handled = true;
      }
    } else if (key === 'ArrowUp') {
      if (count > 0) {
        setActiveIndex(active <= 0 ? count - 1 : active - 1);
        handled = true;
      }
    } else if (key === 'Home') {
      if (count > 0) {
        setActiveIndex(0);
        handled = true;
      }
    } else if (key === 'End') {
      if (count > 0) {
        setActiveIndex(count - 1);
        handled = true;
      }
    } else if (key === 'Enter') {
      const current = activeResult;
      if (current && activateById(current.id)) handled = true;
    }
    if (handled) {
      event.preventDefault?.();
      event.stopPropagation?.();
    }
    return handled;
  }

  function dispose(): void {
    if (disposed) return;
    if (open) closePalette(false);
    disposed = true;
    clearContacts();
    unsubscribeRegistry();
  }

  return {
    get open() {
      return open;
    },
    get query() {
      return query;
    },
    get activeIndex() {
      return active;
    },
    get activeId() {
      return activeEntry?.id ?? null;
    },
    get results() {
      return results;
    },
    get activeResult() {
      return activeResult;
    },
    get contacts() {
      return contacts;
    },
    openPalette,
    closePalette,
    toggle,
    handleLock,
    handleAccountReset,
    setQuery,
    setActiveId,
    setActiveIndex,
    activate,
    activateById,
    handleKeydown,
    refreshChats,
    clearContacts,
    dispose,
  };
}

export type CommandPaletteController = ReturnType<typeof createCommandPalette>;
