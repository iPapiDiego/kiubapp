/** Cursor en el cuadro de texto al abrir un chat, sin robar el foco a nadie. */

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

function readState(area: HTMLTextAreaElement, voiceActive: boolean): ComposerFocusState {
  const active = document.activeElement;
  const search = document.querySelector('#chat-search');
  return {
    voiceActive,
    visible: shown(area),
    locked: document.documentElement.dataset.locked === 'true',
    layerOpen: [...document.querySelectorAll(LAYERS)].some(shown),
    searchOpen: !!search && shown(search),
    typingElsewhere: !!active && active !== area && active.matches(EDITABLE),
  };
}

/** Enfoca al montar el cuadro y cada vez que se vuelve a abrir el mismo chat. */
export function watchComposerFocus(
  area: () => HTMLTextAreaElement | null,
  voiceActive: () => boolean,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const attempt = (): void => {
    clearTimeout(timer);
    // Un instante después: la lista y la sección ya movieron lo suyo. Sin
    // requestAnimationFrame, que no corre con la ventana oculta.
    timer = setTimeout(() => {
      const target = area();
      if (target && composerMayTakeFocus(readState(target, voiceActive()))) placeCaretAtEnd(target);
    }, 30);
  };
  const onOpen = (event: Event): void => {
    if (opensChat(event as Event & { key?: string })) attempt();
  };
  attempt();
  document.addEventListener('click', onOpen);
  document.addEventListener('keydown', onOpen);
  window.addEventListener('shell-open-chat', attempt);
  return () => {
    clearTimeout(timer);
    document.removeEventListener('click', onOpen);
    document.removeEventListener('keydown', onOpen);
    window.removeEventListener('shell-open-chat', attempt);
  };
}
