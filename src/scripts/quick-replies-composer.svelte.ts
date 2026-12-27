import type { QuickReply } from '../types/quick-replies';
import { currentConversation, selectionForChat } from './conversation-bus';
import {
  filterQuickReplies,
  findQuickReplyQuery,
  moveQuickReplyIndex,
  renderQuickReplyText,
} from './quick-replies';
import { createQuickReplyRepository } from './quick-replies-repository';
import {
  loadQuickReplies,
  quickRepliesSnapshot,
  subscribeQuickReplies,
  type QuickReplyRepository,
} from './quick-replies-store';

export interface QuickReplyContext {
  name: string;
  now?: Date;
}

export interface QuickReplyComposerOptions {
  getText: () => string;
  setText: (value: string, caret: number) => void;
  editing: () => boolean;
  getArea: () => HTMLTextAreaElement | null;
  repository?: QuickReplyRepository;
  getContext?: () => QuickReplyContext;
  /** Chat de este cuadro; si falta, el chat abierto (un solo panel). */
  chatJid?: string;
  /** Se llama al abrirse la lista para cerrar otras listas del cuadro. */
  onOpen?: () => void;
  /** Inserción nativa; por defecto usa execCommand para conservar Cmd/Ctrl+Z. */
  insertNative?: (area: HTMLTextAreaElement, start: number, end: number, value: string) => boolean;
}

interface ListAttrs {
  role: 'combobox';
  'aria-autocomplete': 'list';
  'aria-haspopup': 'listbox';
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
  'aria-activedescendant': string | undefined;
}

let instanceSeq = 0;

/** Sustituye el tramo seleccionado como edición nativa, para que Cmd/Ctrl+Z lo deshaga. */
export function nativeInsertText(
  area: HTMLTextAreaElement,
  start: number,
  end: number,
  value: string,
): boolean {
  if (typeof document === 'undefined' || typeof document.execCommand !== 'function') return false;
  try {
    area.focus();
    area.setSelectionRange(start, end);
    return document.execCommand('insertText', false, value) === true;
  } catch {
    return false;
  }
}

/** Estado, teclado e inserción de frases rápidas con `/`, fuera de Composer.svelte. */
export function createQuickReplyComposer(options: QuickReplyComposerOptions) {
  const repository = options.repository ?? createQuickReplyRepository();
  const listboxId = `quick-reply-list-${++instanceSeq}`;
  const optionId = (index: number): string => `${listboxId}-option-${index}`;
  let open = $state(false);
  let items = $state<QuickReply[]>([]);
  let activeIndex = $state(0);
  let composing = $state(false);
  let queryStart = 0;
  let queryEnd = 0;
  let lastQuery = '';
  let lastText = options.getText();
  let lastArea: HTMLTextAreaElement | null = null;
  let catalog: QuickReply[] = [...quickRepliesSnapshot()];
  let disposed = false;

  function close(): void {
    open = false;
    items = [];
    lastQuery = '';
    activeIndex = 0;
  }

  function refresh(area: HTMLTextAreaElement | null = options.getArea(), value?: string): void {
    if (disposed || composing || options.editing()) {
      close();
      return;
    }
    lastArea = area;
    const text = value ?? (area ? area.value : options.getText());
    const caret = area ? area.selectionStart : text.length;
    const query = findQuickReplyQuery(text, caret);
    if (!query) {
      close();
      return;
    }
    const next = filterQuickReplies(catalog, query.query);
    if (next.length === 0) {
      close();
      return;
    }
    if (!open || query.query !== lastQuery) activeIndex = 0;
    lastQuery = query.query;
    queryStart = query.start;
    queryEnd = caret;
    activeIndex = Math.max(0, Math.min(activeIndex, next.length - 1));
    items = next;
    open = true;
    options.onOpen?.();
  }

  function observe(nextText: string): void {
    if (disposed || nextText === lastText) return;
    lastText = nextText;
    close();
  }

  function input(area: HTMLTextAreaElement | null): void {
    if (composing) return;
    const value = area ? area.value : options.getText();
    observe(value);
    if (options.editing()) {
      close();
      return;
    }
    refresh(area, value);
  }

  function compositionStart(): void {
    if (options.editing()) return;
    composing = true;
    close();
  }

  function compositionEnd(area: HTMLTextAreaElement | null): void {
    if (options.editing()) return;
    composing = false;
    input(area);
  }

  function choose(index: number): void {
    if (options.editing()) return;
    const item = items[index];
    if (!item) return;
    const chat = options.chatJid ? selectionForChat(options.chatJid) : currentConversation();
    const fallbackName = chat?.name ?? '';
    const rendered = renderQuickReplyText(item.text, options.getContext?.() ?? { name: fallbackName });
    const text = options.getText();
    const start = queryStart;
    const end = Math.max(queryEnd, start);
    const nextText = `${text.slice(0, start)}${rendered}${text.slice(end)}`;
    const caret = start + rendered.length;
    close();
    const area = options.getArea();
    const insert = options.insertNative ?? nativeInsertText;
    if (area && insert(area, start, end, rendered)) return;
    options.setText(nextText, caret);
  }

  function handleKey(event: KeyboardEvent): boolean {
    if (!open || items.length === 0) return false;
    if (event.isComposing || event.keyCode === 229 || composing) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      activeIndex = moveQuickReplyIndex(activeIndex, event.key === 'ArrowDown' ? 1 : -1, items.length);
      return true;
    }
    if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
      event.preventDefault();
      choose(activeIndex);
      return true;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return true;
    }
    if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) close();
    return false;
  }

  const syncCatalog = (): void => {
    if (disposed) return;
    catalog = [...quickRepliesSnapshot()];
    if (open) refresh(lastArea);
  };
  const unsubscribe = subscribeQuickReplies(syncCatalog);
  void loadQuickReplies(repository).then(syncCatalog, () => {});

  return {
    get open() { return open; },
    get items() { return items; },
    get activeIndex() { return activeIndex; },
    get listboxId() { return listboxId; },
    get attrs(): ListAttrs {
      return {
        role: 'combobox',
        'aria-autocomplete': 'list',
        'aria-haspopup': 'listbox',
        'aria-expanded': open,
        'aria-controls': open ? listboxId : undefined,
        'aria-activedescendant': open && items[activeIndex] ? optionId(activeIndex) : undefined,
      };
    },
    optionId,
    observe,
    input,
    compositionStart,
    compositionEnd,
    handleKey,
    choose,
    close,
    destroy(): void {
      disposed = true;
      unsubscribe();
      close();
    },
  };
}
