import type { Message } from '../types/wa';
import type { ComposerMenuKind, RichSendKind } from './composer-types';
import type { SendKind } from './conversation-media';

export type RichOpener = 'attach' | 'sticker';

interface Options {
  getArea: () => HTMLTextAreaElement | null;
  onpick: (kind: SendKind) => Promise<boolean>;
  /** Chat que se fija al abrir una ventana nueva (nunca el chat activo). */
  getChatJid?: () => string;
  /** Cita vigente al abrir; el envío solo la quita si sigue siendo la misma. */
  getReplyId?: () => string | null;
  /** Falso al editar, grabar voz o si el chat no admite envío. */
  canOpen?: () => boolean;
  /** Cierra las listas de menciones y frases al abrir otra capa. */
  onOpen?: () => void;
  /** Bloqueo o cambio de cuenta: cierra también lo que no vive en este estado. */
  onReset?: () => void;
  /** Se abrió una ventana nueva (para reiniciar estados del cuadro). */
  onRichOpen?: () => void;
}

/** Solo se quita la cita si el envío se abrió con ella y sigue siendo la misma. */
export function shouldClearReply(
  currentReplyId: string | null,
  openedReplyId: string | null,
): boolean {
  return openedReplyId !== null && currentReplyId === openedReplyId;
}

interface RichLayerOptions {
  menus: {
    readonly richOpen: RichSendKind | null;
    readonly richOpener: RichOpener | null;
    readonly richReplyId: string | null;
    readonly richToken: number;
    closeRich(): void;
  };
  replyId: () => string | null;
  attachButton: () => HTMLButtonElement | null;
  stickerButton: () => HTMLButtonElement | null;
  textarea: () => HTMLTextAreaElement | null;
  cancelReply: () => void;
  afterUpdate: () => Promise<void>;
}

/** Apertura y cierre de las ventanas nuevas: foco de vuelta y cita pendiente. */
export function createComposerRichLayers(options: RichLayerOptions) {
  let focusComposerAfterSend = false;

  function resetFocusAfterSend(): void {
    focusComposerAfterSend = false;
  }

  /** Cierra la ventana nueva activa; al salir con Esc o Cancelar devuelve el foco. */
  function closeRichLayer(restoreFocus = false): void {
    const opener = options.menus.richOpener;
    const wasOpen = options.menus.richOpen !== null;
    const toComposer = focusComposerAfterSend;
    focusComposerAfterSend = false;
    options.menus.closeRich();
    if (!restoreFocus || !wasOpen) return;
    void options.afterUpdate().then(() => {
      if (options.menus.richOpen !== null) return;
      if (toComposer) {
        options.textarea()?.focus({ preventScroll: true });
        return;
      }
      const button = opener === 'sticker' ? options.stickerButton()
        : opener === 'attach' ? options.attachButton() : null;
      if (button && button.isConnected !== false && !button.disabled) {
        button.focus({ preventScroll: true });
      } else {
        options.textarea()?.focus({ preventScroll: true });
      }
    });
  }

  /** La ventana confirma el envío: solo quita la cita si sigue siendo la misma. */
  function handleRichSent(
    _message?: Message,
    openedReplyId: string | null = options.menus.richReplyId,
    openedToken?: number,
  ): void {
    if (shouldClearReply(options.replyId(), openedReplyId)) options.cancelReply();
    const sameWindow = openedToken === undefined || openedToken === options.menus.richToken;
    if (sameWindow && options.menus.richOpen !== null && options.menus.richOpen !== 'sticker') {
      focusComposerAfterSend = true;
    }
  }

  return { resetFocusAfterSend, closeRichLayer, handleRichSent };
}

/** Cierra las capas al cambiar de chat, salvo en el primer render. */
export function watchComposerChatJid(getJid: () => string, onReset: () => void): void {
  let lastChatJid = '';
  let chatJidSeen = false;
  $effect(() => {
    const jid = getJid();
    if (!chatJidSeen) {
      chatJidSeen = true;
      lastChatJid = jid;
      return;
    }
    if (jid === lastChatJid) return;
    lastChatJid = jid;
    onReset();
  });
}

/** Libera las escuchas y el estado de las capas al desmontar el cuadro. */
export function disposeComposerLayers(options: {
  menus: { dispose(): void };
  typing: { stop(): void };
  mention: { destroy(): void };
  quick: { destroy(): void };
}): void {
  options.menus.dispose();
  options.typing.stop();
  options.mention.destroy();
  options.quick.destroy();
}

/** Estado de las capas del compositor: emojis, adjuntos y ventanas nuevas. */
export function createComposerMenus(options: Options) {
  let emojiOpen = $state(false);
  let mediaOpen = $state(false);
  let mediaBusy = $state(false);
  let richOpen = $state<RichSendKind | null>(null);
  let richChatJid = $state('');
  let richReplyId = $state<string | null>(null);
  let richOpener = $state<RichOpener | null>(null);
  let richToken = $state(0);
  let wantWatch = false;
  let watching = false;

  function allowed(): boolean {
    return options.canOpen ? options.canOpen() : true;
  }

  function anyOwnOpen(): boolean {
    return emojiOpen || mediaOpen || richOpen !== null;
  }

  function onLock(event: Event): void {
    const locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
    if (!locked) return;
    resetFromOutside();
  }

  function onState(event: Event): void {
    const state = (event as CustomEvent<{ state?: unknown }>).detail?.state;
    if (state !== 'logged_out' && state !== 'unpaired') return;
    resetFromOutside();
  }

  function resetFromOutside(): void {
    wantWatch = false;
    stopWatching();
    closeAll();
    options.onReset?.();
  }

  function startWatching(): void {
    if (watching) return;
    const win = typeof window === 'undefined' ? null : window;
    if (!win || typeof win.addEventListener !== 'function') return;
    watching = true;
    win.addEventListener('shell-lock-changed', onLock);
    win.addEventListener('wa-state-change', onState);
  }

  function stopWatching(): void {
    if (!watching) return;
    watching = false;
    window.removeEventListener('shell-lock-changed', onLock);
    window.removeEventListener('wa-state-change', onState);
  }

  /** Activa o suelta las escuchas de bloqueo cuando hay alguna capa abierta. */
  function setWatching(active: boolean): void {
    wantWatch = active;
    if (wantWatch || anyOwnOpen()) startWatching();
    else stopWatching();
  }

  function syncWatchers(): void {
    if (wantWatch || anyOwnOpen()) startWatching();
    else stopWatching();
  }

  function otherLayerOpened(): void {
    syncWatchers();
    options.onOpen?.();
  }

  function closeRich(): void {
    richOpen = null;
    richOpener = null;
    syncWatchers();
  }

  function toggleEmoji(): void {
    // Los emojis se pueden seguir usando al editar un mensaje, como antes.
    if (emojiOpen) {
      emojiOpen = false;
      syncWatchers();
      return;
    }
    emojiOpen = true;
    mediaOpen = false;
    richOpen = null;
    richOpener = null;
    otherLayerOpened();
  }

  function toggleMedia(): void {
    if (!mediaOpen && !allowed()) return;
    if (mediaOpen) {
      mediaOpen = false;
      syncWatchers();
      return;
    }
    emojiOpen = false;
    richOpen = null;
    richOpener = null;
    mediaOpen = true;
    otherLayerOpened();
  }

  function openMedia(): void {
    if (!mediaOpen && !allowed()) return;
    emojiOpen = false;
    richOpen = null;
    richOpener = null;
    mediaOpen = true;
    otherLayerOpened();
  }

  function closeEmoji(): void {
    emojiOpen = false;
    syncWatchers();
  }

  function closeMedia(): void {
    mediaOpen = false;
    syncWatchers();
  }

  function closeAll(): void {
    emojiOpen = false;
    mediaOpen = false;
    richOpen = null;
    richOpener = null;
    syncWatchers();
  }

  function openRich(kind: RichSendKind): void {
    if (!allowed() || mediaBusy) return;
    const jid = (options.getChatJid?.() ?? '').trim();
    if (!jid) return;
    emojiOpen = false;
    mediaOpen = false;
    richChatJid = jid;
    richReplyId = options.getReplyId?.() ?? null;
    richOpener = kind === 'sticker' ? 'sticker' : 'attach';
    richToken += 1;
    richOpen = kind;
    options.onRichOpen?.();
    otherLayerOpened();
  }

  function toggleSticker(): void {
    if (richOpen === 'sticker') closeRich();
    else openRich('sticker');
  }

  /** Abre el selector y llena la bandeja; no envía nada. */
  async function pickKind(kind: SendKind): Promise<void> {
    mediaOpen = false;
    syncWatchers();
    if (mediaBusy) return;
    mediaBusy = true;
    try {
      await options.onpick(kind);
    } finally {
      mediaBusy = false;
      options.getArea()?.focus();
    }
  }

  async function pickMenu(kind: ComposerMenuKind): Promise<void> {
    if (kind === 'poll' || kind === 'location' || kind === 'contact') {
      mediaOpen = false;
      openRich(kind);
      return;
    }
    await pickKind(kind);
  }

  function dispose(): void {
    wantWatch = false;
    stopWatching();
  }

  return {
    get emojiOpen() { return emojiOpen; },
    set emojiOpen(value: boolean) { emojiOpen = value; syncWatchers(); },
    get mediaOpen() { return mediaOpen; },
    set mediaOpen(value: boolean) { mediaOpen = value; syncWatchers(); },
    get mediaBusy() { return mediaBusy; },
    get richOpen() { return richOpen; },
    get richChatJid() { return richChatJid; },
    get richReplyId() { return richReplyId; },
    get richOpener() { return richOpener; },
    get richToken() { return richToken; },
    toggleEmoji,
    toggleMedia,
    toggleSticker,
    openMedia,
    openRich,
    closeRich,
    closeEmoji,
    closeMedia,
    closeAll,
    pickKind,
    pickMenu,
    setWatching,
    dispose,
  };
}
