import type { Participant } from '../types/people';
import type { Chat } from '../types/wa';
import { chatInfoCache } from './people-data';
import { currentConversation } from './conversation-bus';
import {
  applyMentionSelection, filterMentionMembers, findMentionQuery, moveMentionIndex,
  updateMentionEntries, MAX_MENTIONS, type MentionEntry,
} from './mentions-compose';
import { mentionDrafts, rememberOutgoingMentions } from './mentions-state';

interface Options {
  /** Chat de este cuadro; si falta, el abierto (un solo panel). */
  chatJid?: string;
  chatKind?: Chat['kind'];
  getText: () => string;
  setText: (value: string, caret: number) => void;
  editing: () => boolean;
  getArea: () => HTMLTextAreaElement | null;
}

interface MentionAttrs {
  role: 'combobox';
  'aria-autocomplete': 'list';
  'aria-haspopup': 'listbox';
  'aria-expanded': boolean;
  'aria-controls': string | undefined;
  'aria-activedescendant': string | undefined;
}

let instanceSeq = 0;

/** Estado y teclado de la lista de menciones, fuera de Composer.svelte. */
export function createMentionComposer(options: Options) {
  const selected = currentConversation();
  const chatJid = options.chatJid ?? selected?.jid ?? '';
  const kind = options.chatKind ?? (selected?.jid === chatJid || !options.chatJid
    ? selected?.kind
    : chatJid.endsWith('@g.us') ? 'group' : chatJid ? 'direct' : undefined);
  const eligible = kind === 'group' && chatJid.endsWith('@g.us');
  const listboxId = `mention-list-${++instanceSeq}`;
  const optionId = (index: number): string => `${listboxId}-option-${index}`;
  let open = $state(false);
  let items = $state<Participant[]>([]);
  let activeIndex = $state(0);
  let composing = $state(false);
  let queryStart = 0;
  let queryEnd = 0;
  let lastQuery = '';
  let lastText = options.getText();
  let entries: MentionEntry[] = eligible ? mentionDrafts.load(chatJid, lastText) : [];
  let members: Participant[] = [];
  let loading = false;
  let disposed = false;
  let lastArea: HTMLTextAreaElement | null = null;
  let restoring = false;
  const onRestore = (event: Event): void => {
    const detail = (event as CustomEvent<{ replace?: boolean; jid?: string }>).detail;
    if (detail?.jid && detail.jid !== chatJid) return;
    if ((detail?.replace || !options.getText()) && !options.editing()) restoring = true;
  };
  if (typeof window !== 'undefined') window.addEventListener('wa-draft-restored', onRestore);

  function close(): void {
    open = false;
    items = [];
    lastQuery = '';
    activeIndex = 0;
  }

  function ensureMembers(): void {
    if (loading || members.length > 0 || !chatJid) return;
    loading = true;
    void chatInfoCache.get(chatJid).then((info) => {
      if (disposed) return;
      members = (info.group?.participants ?? []).filter((member) => member.jid.length > 0);
      loading = false;
      refresh(lastArea);
    }, () => { if (!disposed) loading = false; });
  }

  function refresh(area: HTMLTextAreaElement | null = options.getArea(), value?: string): void {
    if (!eligible || disposed || composing || options.editing()) { close(); return; }
    lastArea = area;
    const text = value ?? (area ? area.value : options.getText());
    const caret = area ? area.selectionStart : text.length;
    const query = findMentionQuery(text, caret, true);
    if (!query) { close(); return; }
    ensureMembers();
    const next = filterMentionMembers(members, query.query).slice(0, MAX_MENTIONS);
    if (next.length === 0) { close(); return; }
    queryStart = query.start;
    queryEnd = caret;
    if (lastQuery !== query.query || !open) { activeIndex = 0; lastQuery = query.query; }
    activeIndex = Math.max(0, Math.min(activeIndex, next.length - 1));
    items = next;
    open = true;
  }

  function observe(nextText: string): void {
    if (disposed || composing) return;
    if (options.editing()) { close(); return; }
    if (restoring) {
      restoring = false;
      entries = eligible ? mentionDrafts.load(chatJid, nextText) : [];
      lastText = nextText;
      close();
      return;
    }
    if (nextText === lastText) return;
    entries = updateMentionEntries(entries, lastText, nextText);
    lastText = nextText;
    if (eligible) mentionDrafts.save(chatJid, nextText, entries);
    close();
    if (!nextText) entries = [];
  }

  /** Recarga las menciones guardadas del borrador (por ejemplo, al salir de editar). */
  function reload(nextText: string): void {
    entries = eligible ? mentionDrafts.load(chatJid, nextText) : [];
    lastText = nextText;
    restoring = false;
    close();
  }

  function input(area: HTMLTextAreaElement | null): void {
    if (composing) return;
    const value = area ? area.value : options.getText();
    observe(value);
    refresh(area, value);
  }

  function compositionStart(): void {
    if (!eligible) return;
    composing = true;
    close();
  }

  function compositionEnd(area: HTMLTextAreaElement | null): void {
    if (!eligible) return;
    composing = false;
    input(area);
  }

  function choose(index: number): void {
    if (options.editing()) return;
    const member = items[index];
    if (!member) return;
    const result = applyMentionSelection(options.getText(), queryStart, queryEnd, member, entries);
    entries = result.entries;
    lastText = result.text;
    if (eligible) mentionDrafts.save(chatJid, result.text, entries);
    close();
    options.setText(result.text, result.caret);
  }

  function handleKey(event: KeyboardEvent): boolean {
    if (!open || items.length === 0) return false;
    if (event.isComposing || event.keyCode === 229 || composing) return false;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      activeIndex = moveMentionIndex(activeIndex, event.key === 'ArrowDown' ? 1 : -1, items.length);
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

  function outgoing() {
    observe(options.getText());
    const text = options.getText();
    return rememberOutgoingMentions(chatJid, text, entries);
  }

  return {
    get open() { return open; },
    get items() { return items; },
    get activeIndex() { return activeIndex; },
    get listboxId() { return listboxId; },
    get attrs(): MentionAttrs {
      return {
        role: 'combobox',
        'aria-autocomplete': 'list',
        'aria-haspopup': 'listbox',
        'aria-expanded': open,
        'aria-controls': open ? listboxId : undefined,
        'aria-activedescendant': open && items[activeIndex] ? optionId(activeIndex) : undefined,
      };
    },
    optionId, observe, input, compositionStart, compositionEnd, handleKey, choose, reload, outgoing, close,
    destroy(): void { disposed = true; loading = false; if (typeof window !== 'undefined') window.removeEventListener('wa-draft-restored', onRestore); close(); },
  };
}
