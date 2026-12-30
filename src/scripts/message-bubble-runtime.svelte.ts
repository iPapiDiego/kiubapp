import { opensMessageMenu } from './message-context-target';
import { untrack } from 'svelte';
import type { Message } from '../types/wa';
import { chatMediaViewer } from './chat-media-viewer';
import { placeFloatingBar, resolveLayerBounds } from './floating-placement';
import type { MenuAnchor } from './message-menu';
import { readReadReceipts, subscribeReadReceipts } from './receipts-preference';
import { freshReactions } from './message-motion';
import { openPerson } from './chat-info-panel.svelte';
import { authorName } from './group-authors';

export type StatusIcon = '' | 'schedule' | 'done' | 'done_all' | 'error';

/** Clase de la burbuja según tipo, autor, grupo y enlace. */
export function bubbleClassFor(message: Message, flags: {
  isText: boolean; isWaiting: boolean; photoGroup: boolean; fromMe: boolean;
}): string {
  if (message.kind === 'sticker') return 'flex min-w-0 flex-col gap-gutter-xs p-0';
  const base = flags.isText || flags.isWaiting
    ? 'flex min-w-0 max-w-full flex-wrap items-end justify-start gap-x-gutter-sm gap-y-gutter-xs rounded-xl text-on-surface '
    : 'flex min-w-0 flex-col gap-gutter-xs rounded-xl text-on-surface ';
  const width = flags.photoGroup ? 'w-[444px] max-w-full ' : '';
  const linkWidth = flags.isText && message.link ? (flags.fromMe ? 'msg-with-link-out ' : 'msg-with-link-in ') : '';
  return flags.fromMe
    ? `${base}${width}${linkWidth}glass-bubble-out px-gutter-lg py-gutter-md rounded-br-sm`
    : `${base}${width}${linkWidth}glass-bubble-in p-gutter-md rounded-bl-sm`;
}

/** Pie de foto del grupo: el último mensaje con texto visible. */
export function captionFor(message: Message, group?: Message[]): string {
  if (group && group.length > 1) {
    for (let i = group.length - 1; i >= 0; i -= 1) {
      const value = group[i]?.caption?.trim();
      if (value) return value;
    }
  }
  return message.caption?.trim() ?? '';
}

export function isMediaMessage(message: Message, isWaiting: boolean): boolean {
  return message.kind !== 'text' && message.kind !== 'deleted' && message.kind !== 'system' && !isWaiting;
}

export function statusKindFor(status: string | null | undefined): StatusIcon {
  if (status === 'pending') return 'schedule';
  if (status === 'sent') return 'done';
  if (status === 'delivered' || status === 'read') return 'done_all';
  if (status === 'failed') return 'error';
  return '';
}

interface RuntimeOptions {
  message: () => Message;
  group: () => Message[] | undefined;
  rootEl: () => HTMLDivElement | null;
  innerEl: () => HTMLDivElement | null;
  bubbleEl: () => HTMLDivElement | null;
  capsuleEl: () => HTMLDivElement | null;
  reactButtonEl: () => HTMLButtonElement | null;
  canReact: () => boolean;
  hasMenu: () => boolean;
  onreact: (emoji: string) => void;
  onreply: (message: Message) => void;
}

/** Estado y acciones de la burbuja: reacciones, menú, selector y barra flotante. */
export function createMessageBubbleRuntime(options: RuntimeOptions) {
  let reactionOpen = $state(false);
  let contextOpen = $state(false);
  let pickerOpen = $state(false);
  let menuAnchor = $state<MenuAnchor | null>(null);
  let capsuleStyle = $state('');
  let hovered = $state(false);
  let focused = $state(false);
  let readReceipts = $state(readReadReceipts());
  let opener: HTMLElement | null = null;
  // Foto de un grupo sobre la que se abrió el menú; null = la del mensaje.
  let viewId = $state<string | null>(null);
  let placeFrame: number | null = null;

  $effect(() => subscribeReadReceipts((enabled) => { readReceipts = enabled; }));

  // Solo rebotan las reacciones que cambian con la fila montada, no al reciclarla.
  let popped = $state<string[]>([]);
  let knownReactions = untrack(() => options.message().reactions);
  $effect.pre(() => {
    const next = options.message().reactions;
    untrack(() => {
      const fresh = freshReactions(knownReactions, next);
      knownReactions = next;
      if (fresh.length > 0) popped = fresh;
    });
  });

  const reactionsOpen = $derived(reactionOpen && options.canReact());
  const actionsOpen = $derived(reactionsOpen || contextOpen || pickerOpen);
  const barVisibility = $derived(actionsOpen
    ? 'opacity-100 pointer-events-auto'
    : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto '
      + 'group-focus-within:opacity-100 group-focus-within:pointer-events-auto');

  function placeCapsule(): void {
    const inner = options.innerEl();
    const bubbleEl = options.bubbleEl();
    const capsule = options.capsuleEl();
    if (!inner || !bubbleEl || !capsule) return;
    const bubble = bubbleEl.getBoundingClientRect();
    const origin = inner.getBoundingClientRect();
    const log = inner.closest<HTMLElement>('[role="log"]');
    const viewport = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    const preferred = log ? log.getBoundingClientRect() : viewport;
    const size = { width: capsule.offsetWidth, height: capsule.offsetHeight };
    const bounds = resolveLayerBounds(size, preferred, viewport);
    const pos = placeFloatingBar({
      bubble,
      bounds,
      size,
      side: options.message().from_me ? 'left' : 'right',
      gap: 6,
      margin: 8,
    });
    capsuleStyle = `left: ${Math.round(pos.left - origin.left)}px; `
      + `top: ${Math.round(pos.top - origin.top)}px;`;
  }

  function schedulePlace(): void {
    if (placeFrame !== null) return;
    placeFrame = requestAnimationFrame(() => {
      placeFrame = null;
      placeCapsule();
    });
  }

  $effect(() => {
    const targets: HTMLElement[] = [];
    const bubble = options.bubbleEl();
    const capsule = options.capsuleEl();
    if (bubble) targets.push(bubble);
    if (capsule) targets.push(capsule);
    if (targets.length === 0) return;
    const observer = new ResizeObserver(() => placeCapsule());
    for (const target of targets) observer.observe(target);
    placeCapsule();
    return () => observer.disconnect();
  });

  $effect(() => {
    const active = hovered || focused || actionsOpen;
    if (!active) return;
    const onScroll = (): void => schedulePlace();
    const onResize = (): void => schedulePlace();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    placeCapsule();
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      if (placeFrame !== null) {
        cancelAnimationFrame(placeFrame);
        placeFrame = null;
      }
    };
  });

  function onMouseEnter(): void {
    hovered = true;
    placeCapsule();
  }

  function onMouseLeave(): void {
    hovered = false;
  }

  function onFocusIn(): void {
    focused = true;
    placeCapsule();
  }

  function onFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget;
    const root = options.rootEl();
    if (!(next instanceof Node) || !root?.contains(next)) focused = false;
  }

  function openAuthor(): void {
    // Terminar de seleccionar texto no abre la ficha.
    if (!window.getSelection()?.toString()) {
      const message = options.message();
      openPerson(message.sender_jid, authorName(message), message.chat_jid);
    }
  }

  function toggleReactions(): void {
    if (!options.canReact()) return;
    reactionOpen = !reactionOpen;
    if (reactionOpen) {
      contextOpen = false;
      opener = null;
    }
  }

  function closeReactions(): void {
    reactionOpen = false;
    options.reactButtonEl()?.focus({ preventScroll: true });
  }

  function openPicker(): void {
    pickerOpen = true;
  }

  function closePicker(): void {
    pickerOpen = false;
  }

  function pickFromPicker(emoji: string): void {
    const fromReactions = reactionsOpen;
    pickerOpen = false;
    reactionOpen = false;
    options.onreact(emoji);
    if (contextOpen) {
      closeMenu();
    } else if (fromReactions) {
      queueMicrotask(() => options.reactButtonEl()?.focus({ preventScroll: true }));
    }
  }

  function openMore(event: MouseEvent): void {
    if (!options.hasMenu()) return;
    const button = event.currentTarget as HTMLElement;
    opener = button;
    menuAnchor = { kind: 'rect', rect: button.getBoundingClientRect() };
    reactionOpen = false;
    pickerOpen = false;
    viewId = null;
    contextOpen = true;
  }

  /** Id de la foto pulsada dentro de la cuadrícula de un grupo. */
  function tileId(target: EventTarget | null): string | null {
    const tile = target instanceof Element ? target.closest('.grid-cols-2 > *') : null;
    const group = options.group();
    const inner = options.bubbleEl();
    if (!group || !tile?.parentElement || !inner?.contains(tile)) return null;
    return group[Array.from(tile.parentElement.children).indexOf(tile)]?.id ?? null;
  }

  function openContext(event: MouseEvent): void {
    event.preventDefault();
    if (!options.hasMenu() || !opensMessageMenu(event)) return;
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (event.clientX === 0 && event.clientY === 0 && event.target instanceof Element) {
      menuAnchor = { kind: 'rect', rect: event.target.getBoundingClientRect() };
    } else {
      menuAnchor = { kind: 'point', x: event.clientX, y: event.clientY };
    }
    viewId = tileId(event.target);
    reactionOpen = false;
    pickerOpen = false;
    contextOpen = true;
  }

  function closeMenu(): void {
    contextOpen = false;
    const target = opener;
    opener = null;
    if (target?.isConnected) target.focus({ preventScroll: true });
  }

  function openViewer(): void {
    const message = options.message();
    if (chatMediaViewer && message) void chatMediaViewer.openMedia(message.chat_jid, viewId ?? message.id);
  }

  return {
    get readReceipts() { return readReceipts; },
    get popped() { return popped; },
    get reactionOpen() { return reactionOpen; },
    get contextOpen() { return contextOpen; },
    get pickerOpen() { return pickerOpen; },
    get menuAnchor() { return menuAnchor; },
    get capsuleStyle() { return capsuleStyle; },
    get viewId() { return viewId; },
    get reactionsOpen() { return reactionsOpen; },
    get barVisibility() { return barVisibility; },
    onMouseEnter,
    onMouseLeave,
    onFocusIn,
    onFocusOut,
    openAuthor,
    toggleReactions,
    closeReactions,
    openPicker,
    closePicker,
    pickFromPicker,
    openMore,
    openContext,
    closeMenu,
    openViewer,
    clearPopped: () => { popped = []; },
  };
}
