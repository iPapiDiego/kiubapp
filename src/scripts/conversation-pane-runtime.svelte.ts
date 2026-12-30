import { tick, untrack } from 'svelte';
import { audioPlayer } from './audio-player';
import { loadChatCalls, onCallEnded, onCallLog, onIncomingCall } from './f5-data';
import { detectPlatform } from '../lib/platform';
import { activePanel, chatSearchForChat, type ChatSelection, type PanelSide } from './conversation-bus';
import { acquirePanelVoice } from './conversation-panel-voice';
import { callsInWindow } from './call-log';
import { showChatCalls } from './chat-calls';
import { CHAT_SEARCH_EVENT } from '../components/whatsapp/info/panel-actions';
import type { WaCall } from '../types/wa';
import type { createConversationController } from './conversation-controller.svelte';

type ConversationStore = ReturnType<typeof createConversationController>;

/** Voz del panel y su aviso; el estado nace y muere con el panel. */
export function createPaneVoice(native: boolean, store: ConversationStore) {
  let voiceNotice = $state('');
  const panelVoice = acquirePanelVoice({
    native,
    platform: detectPlatform(),
    chatJid: () => store.chat?.jid ?? null,
    getMessages: () => store.messages,
    setMessages: (list) => store.setMessages(list),
    getReply: () => store.replyTo,
    clearReply: () => store.setReply(null),
    scheduleDemo: (id, jid) => store.scheduleDemoVoice(id, jid),
    notice: {
      getNotice: () => voiceNotice,
      setNotice: (value) => { voiceNotice = value; },
    },
  });
  return { panelVoice, voice: panelVoice.voice };
}

/** Carga las llamadas del chat activo y las publica para la ventana de llamadas. */
export function watchPaneCalls(getJid: () => string | null, store: ConversationStore): void {
  let chatCalls = $state.raw<{ jid: string; calls: WaCall[] } | null>(null);
  $effect(() => {
    const jid = getJid();
    chatCalls = null;
    // Con la app bloqueada no hay chat: nada queda en memoria.
    if (!jid) return;
    let alive = true;
    let seq = 0;
    const load = (): void => {
      const current = ++seq;
      void loadChatCalls(jid).then((calls) => {
        if (alive && current === seq) chatCalls = { jid, calls };
      }).catch(() => {});
    };
    load();
    const stop = onCallLog((change) => { if (change.chat_jid === jid) load(); });
    return () => { alive = false; stop(); };
  });
  $effect(() => {
    const activeJid = getJid();
    const loaded = chatCalls?.jid === activeJid ? chatCalls : null;
    showChatCalls(activeJid, loaded ? callsInWindow(loaded.calls, store.messages, {
      loading: store.loadingFirst,
      failed: store.loadError,
      hasMore: store.nextBefore !== null,
      historical: store.historical,
    }) : []);
  });
}

/** Audio del chat: cola de reproducción, parada al grabar y limpieza de voz. */
export function watchPaneAudio(
  getJid: () => string | null,
  getChat: () => ChatSelection | null,
  store: ConversationStore,
  voice: ReturnType<typeof createPaneVoice>['voice'],
  release: (jid: string) => void,
): () => void {
  let lastVoiceJid: string | null = null;
  $effect(() => {
    const jid = getJid();
    if (jid === lastVoiceJid) return;
    const previous = lastVoiceJid;
    lastVoiceJid = jid;
    voice.onChatChange(jid);
    if (previous) untrack(() => audioPlayer.stopForChat(previous));
  });
  $effect(() => {
    const jid = getJid();
    if (!jid) return;
    return audioPlayer.setQueueFor(jid, () => store.messages);
  });
  $effect(() => {
    const activeChat = getChat();
    if (voice.active && activeChat) {
      const jid = activeChat.jid;
      untrack(() => void release(jid));
    }
    if (voice.active) untrack(() => audioPlayer.stop());
  });
  return () => {
    if (lastVoiceJid) audioPlayer.stopForChat(lastVoiceJid);
  };
}

/** Una llamada entrante calla el audio y corta el encadenado mientras suena. */
export function startIncomingCallQuiet(): () => void {
  let ringing: ReturnType<typeof setTimeout> | undefined;
  const quiet = (value: boolean): void => {
    clearTimeout(ringing);
    audioPlayer.setAutoNext(!value);
    if (value) ringing = setTimeout(() => quiet(false), 90_000);
  };
  const stopRing = onIncomingCall(() => { quiet(true); audioPlayer.stop(); });
  const stopEnded = onCallEnded(() => quiet(false));
  return () => {
    stopRing();
    stopEnded();
    clearTimeout(ringing);
  };
}

interface PaneSearchOptions {
  side: PanelSide;
  root: () => ParentNode | null;
  button: () => HTMLButtonElement | null | undefined;
  activeChat: () => ChatSelection | null;
  getJid: () => string | null;
}

/** Búsqueda dentro del chat: foco, atajo de teclado y cierre al cambiar de chat. */
export function createPaneSearch(options: PaneSearchOptions) {
  let searchOpen = $state(false);

  function openSearch(): void {
    searchOpen = true;
    void tick().then(() => {
      const input = options.root()?.querySelector<HTMLInputElement>('[data-chat-search], #chat-search');
      input?.focus();
    });
  }

  function closeSearch(): void {
    searchOpen = false;
    void tick().then(() => options.button()?.focus());
  }

  function searchShortcut(event: KeyboardEvent): void {
    if (activePanel() !== options.side) return;
    const modifier = detectPlatform() === 'macos' ? event.metaKey : event.ctrlKey;
    const view = document.querySelector<HTMLElement>('#chats-view');
    const area = document.querySelector<HTMLElement>('#shell-content-area');
    const activeChat = options.activeChat();
    if (activeChat && !view?.hidden && !area?.hidden && modifier && !event.altKey && !event.shiftKey
      && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      openSearch();
    }
  }

  function onChatSearch(event: Event): void {
    const activeChat = options.activeChat();
    if (!activeChat || !chatSearchForChat(event, activeChat.jid)) return;
    openSearch();
  }

  function attach(): () => void {
    window.addEventListener('keydown', searchShortcut);
    window.addEventListener(CHAT_SEARCH_EVENT, onChatSearch);
    return () => {
      window.removeEventListener('keydown', searchShortcut);
      window.removeEventListener(CHAT_SEARCH_EVENT, onChatSearch);
    };
  }

  let lastJid: string | null = untrack(options.getJid);
  $effect(() => {
    const jid = options.getJid();
    if (jid === lastJid) return;
    lastJid = jid;
    searchOpen = false;
  });

  return {
    get open() { return searchOpen; },
    openSearch,
    closeSearch,
    attach,
  };
}
