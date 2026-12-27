/** Cursor en el cuadro de texto al abrir un chat, sin robar el foco a nadie. */
import { currentConversation, onActivePanelChange } from './conversation-bus';

export interface ComposerFocusState {
  locked: boolean;
  voiceActive: boolean;
  /** Diálogo, menú, selector o visor a la vista. */
  layerOpen: boolean;
  /** Búsqueda dentro del chat en uso. */
  searchOpen: boolean;
  visible: boolean;
  /** La persona escribe en otro campo. */
  typingElsewhere: boolean;
}

export function composerMayTakeFocus(state: ComposerFocusState): boolean {
  return state.visible && !state.locked && !state.voiceActive && !state.layerOpen
    && !state.searchOpen && !state.typingElsewhere;
}

interface Caret {
  readonly value: string;
  scrollTop: number;
  readonly scrollHeight: number;
  focus(options: { preventScroll: boolean }): void;
  setSelectionRange(start: number, end: number): void;
}

export function placeCaretAtEnd(area: Caret): void {
  area.focus({ preventScroll: true });
  area.setSelectionRange(area.value.length, area.value.length);
  area.scrollTop = area.scrollHeight;
}

interface OpenEvent {
  type: string;
  key?: string;
  target: unknown;
}

/** Clic en una fila de chat o Enter sobre la fila señalada; las flechas no abren. */
export function opensChat(event: OpenEvent): boolean {
  const target = event.target as Partial<Pick<Element, 'closest'>> | null;
  const within = (selector: string): boolean => !!target?.closest?.(selector);
  if (event.type === 'click') {
    return within('[id^="chat-option-"]') || within('[id^="archived-option-"]');
  }
  return event.key === 'Enter' && within('[role="listbox"][aria-activedescendant]');
}

const LAYERS = '[role="dialog"], [role="alertdialog"], [role="menu"], dialog[open]';
const EDITABLE = 'input, textarea, select, [contenteditable="true"]';
const shown = (element: Element): boolean => element.getClientRects().length > 0;

/** Enfoca el cuadro de texto del panel indicado, no el primero del documento. */
export function focusPanelComposer(root?: () => ParentNode | null): boolean {
  const input = (root?.() ?? document).querySelector<HTMLElement>('.composer-input');
  if (!input) return false;
  input.focus();
  return true;
}

function readState(
  area: HTMLTextAreaElement,
  voiceActive: boolean,
  scope: ParentNode,
  panelScope = false,
): ComposerFocusState {
  const active = document.activeElement;
  const search = scope.querySelector('[data-chat-search], #chat-search');
  const editable = !!active && active.matches(EDITABLE);
  // Al cambiar de panel, el cuadro del otro panel no impide enfocar el nuevo.
  const otherComposer = panelScope && editable && active !== area && active.matches('.composer-input');
  return {
    voiceActive,
    visible: shown(area),
    locked: document.documentElement.dataset.locked === 'true',
    // Menús, stickers, paleta y visor viven en document.body: se miran en todo el documento.
    layerOpen: [...document.querySelectorAll(LAYERS)].some(shown),
    // El buscador del chat, en cambio, es de su panel.
    searchOpen: !!search && shown(search),
    typingElsewhere: editable && active !== area && !otherComposer,
  };
}

export interface ComposerFocusOptions {
  /** Raíz del panel: búsqueda, capas y cuadro se miran solo dentro de ella. */
  root?: () => ParentNode | null;
  /** Con dos paneles, solo el activo puede llevarse el foco. */
  active?: () => boolean;
  /** Chat de este cuadro; el activo se decide comparándolo con la conversación activa. */
  chatJid?: string;
}

/** Enfoca al montar el cuadro y cada vez que se vuelve a abrir el mismo chat. */
export function watchComposerFocus(
  area: () => HTMLTextAreaElement | null,
  voiceActive: () => boolean,
  options: ComposerFocusOptions = {},
): () => void {
  const isActive = (): boolean => {
    if (options.active) return options.active();
    if (options.chatJid) {
      const current = currentConversation();
      return !current || current.jid === options.chatJid;
    }
    return true;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = (): void => {
    clearTimeout(timer);
    // Un instante después: la lista y la sección ya movieron lo suyo. Sin
    // requestAnimationFrame, que no corre con la ventana oculta.
    timer = setTimeout(() => {
      if (!isActive()) return;
      const foundRoot = options.root?.() ?? null;
      const target = area();
      const panelScope = Boolean(foundRoot) || Boolean(options.chatJid);
      if (target && composerMayTakeFocus(readState(target, voiceActive(), foundRoot ?? document, panelScope))) {
        placeCaretAtEnd(target);
      }
    }, 30);
  };
  const onOpen = (event: Event): void => {
    if (opensChat(event as Event & { key?: string })) attempt();
  };
  attempt();
  const stopPanel = onActivePanelChange(() => { attempt(); });
  document.addEventListener('click', onOpen);
  document.addEventListener('keydown', onOpen);
  window.addEventListener('shell-open-chat', attempt);
  return () => {
    clearTimeout(timer);
    stopPanel();
    document.removeEventListener('click', onOpen);
    document.removeEventListener('keydown', onOpen);
    window.removeEventListener('shell-open-chat', attempt);
  };
}
