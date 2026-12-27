<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { audioPlayer } from '../../../scripts/audio-player';
  import { onCallEnded, onIncomingCall } from '../../../scripts/f5-data';
  import { detectPlatform, isTauriRuntime } from '../../../lib/platform';
  import { callsInWindow, officialCallError } from '../../../scripts/call-log';
  import { showChatCalls } from '../../../scripts/chat-calls';
  import { loadChatAvatar, subscribeChatAvatar } from '../../../scripts/chat-avatar';
  import {
    activatePanel, activePanel, chatSearchForChat, closePanel, requestMessageJump, requestUnarchive,
    swapPanels,
  } from '../../../scripts/conversation-bus';
  import { createConversationController } from '../../../scripts/conversation-controller.svelte';
  import { panelUi, twoPanelsOpen } from '../../../scripts/conversation-panels.svelte';
  import { conversationHeaderActions } from '../../../scripts/conversation-header';
  import { conversationStatusText, isReadOnlyKind } from '../../../scripts/conversation-logic';
  import { openChatMedia } from '../../../scripts/conversation-media-link';
  import { clearDropped, droppedFor, mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import { openOfficialCall } from '../../../scripts/f5-data';
  import { loadChatCalls, onCallLog } from '../../../scripts/f5-data';
  import type { Chat, WaCall } from '../../../types/wa';
  import { supportsOnlinePresence } from '../../../scripts/chats-logic';
  import { acquirePanelVoice } from '../../../scripts/conversation-panel-voice';
  import Icon from '../../ui/Icon.svelte';
  import ContextMenu from '../../ui/ContextMenu.svelte';
  import type { ContextMenuItem } from '../../../scripts/context-menu';
  import ConversationInfo from '../info/ConversationInfo.svelte';
  import HeaderIdentity from '../info/HeaderIdentity.svelte';
  import { chatActions } from '../../../scripts/chat-actions.svelte';
  import Composer from './Composer.svelte';
  import UndoSendBar from './UndoSendBar.svelte';
  import { isUndoShortcut, releaseSend, undoSend } from '../../../scripts/undo-send';
  import ConversationSearch from './ConversationSearch.svelte';
  import DropOverlay from './DropOverlay.svelte';
  import { CHAT_SEARCH_EVENT } from '../info/panel-actions';
  import MessageList from './MessageList.svelte';
  import MessageActionsLayer from './MessageActionsLayer.svelte';
  import SelectionBar from './SelectionBar.svelte';
  import { messageSelection } from '../../../scripts/message-selection.svelte';
  import { SPLIT_WRITE } from '../../../scripts/split-flags';

  const ACTION_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center '
    + 'rounded-full text-on-surface disabled:cursor-default';
  const ACTION_BUTTON_NARROW = 'glass-button inline-flex h-8 w-8 shrink-0 items-center justify-center '
    + 'rounded-full text-on-surface disabled:cursor-default';
  const NARROW_PANEL = 480;

  let { side = 'left' }: { side?: 'left' | 'right' } = $props();
  let rootEl = $state<HTMLDivElement | null>(null);
  let panelWidth = $state(0);
  let moreMenu = $state<{ x: number; y: number } | null>(null);
  const native = isTauriRuntime();
  const initialSide = untrack(() => side);
  const store = createConversationController(native, initialSide, () => rootEl);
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
  const voice = panelVoice.voice;
  let avatar = $state<string | null>(null);
  let lastVoiceJid: string | null = null;
  let searchOpen = $state(false);
  let searchButton = $state<HTMLButtonElement>();
  let callError = $state('');
  let calling = $state(false);
  async function startCall(): Promise<void> {
    if (calling) return;
    calling = true;
    callError = '';
    try {
      await openOfficialCall();
    } catch (reason) {
      callError = officialCallError(reason);
    } finally {
      calling = false;
    }
  }
  function openMore(event: MouseEvent): void {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    moreMenu = event.clientX || event.clientY
      ? { x: event.clientX, y: event.clientY }
      : { x: box.left, y: box.bottom };
  }
  function openSearch(): void {
    searchOpen = true;
    void tick().then(() => {
      const input = rootEl?.querySelector<HTMLInputElement>('[data-chat-search], #chat-search');
      input?.focus();
    });
  }
  function closeSearch(): void { searchOpen = false; void tick().then(() => searchButton?.focus()); }
  function searchShortcut(event: KeyboardEvent): void {
    if (activePanel() !== side) return;
    const modifier = detectPlatform() === 'macos' ? event.metaKey : event.ctrlKey;
    const view = document.querySelector<HTMLElement>('#chats-view');
    const area = document.querySelector<HTMLElement>('#shell-content-area');
    if (activeChat && !view?.hidden && !area?.hidden && modifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
      event.preventDefault(); openSearch();
    }
  }
  function onChatSearch(event: Event): void {
    if (!activeChat || !chatSearchForChat(event, activeChat.jid)) return;
    openSearch();
  }

  const activeChat = $derived(store.chat);
  const activeJid = $derived(activeChat?.jid ?? null);
  /** Objeto seguro para los getters de props hijos que Svelte evalúa al desmontar al bloquear. */
  const fallbackChat: Chat = {
    jid: '', name: '', kind: 'direct', last: null, unread: 0, pinned: false,
    archived: false, muted: false, favorite: false,
  };
  const chat = $derived(activeChat ?? fallbackChat);
  const twoPanels = $derived(twoPanelsOpen());
  const panelActive = $derived(panelUi.active === side);
  const editablePanel = $derived(SPLIT_WRITE || side !== 'right');
  const readOnly = $derived(activeChat !== null && (isReadOnlyKind(activeChat.kind) || !editablePanel));
  // Primer fotograma tras cambiar de chat: hueco vacío, nunca la conversación anterior.
  const ready = $derived(activeChat !== null && store.painted);
  const actions = $derived(conversationHeaderActions(chat));
  const narrowPanel = $derived(panelWidth > 0 && panelWidth <= NARROW_PANEL);
  const moreItems = $derived<ContextMenuItem[]>(actions?.videoCall ? [
    { id: 'video', label: 'Videollamada', icon: 'videocam', onselect: () => void startCall() },
    { id: 'call', label: 'Llamada de voz', icon: 'call', onselect: () => void startCall() },
  ] : []);
  $effect(() => { if (!narrowPanel && moreMenu !== null) moreMenu = null; });
  let undoReserve = $state<{ jid: string; height: number } | null>(null);
  const undoInset = $derived(undoReserve && undoReserve.jid === chat?.jid ? undoReserve.height : 0);
  const statusText = $derived(
    activeChat ? conversationStatusText(activeChat.kind, store.presence) : '',
  );
  const panelLabel = $derived(twoPanels && activeChat
    ? `Conversación con ${activeChat.name}${panelActive ? ', panel activo' : ''}`
    : 'Conversación activa');
  const searchInputId = $derived(twoPanels ? `chat-search-${side}` : undefined);
  const editingForChat = $derived(activeChat ? chatActions.editingFor(activeChat.jid) : null);

  // La foto depende solo del jid: sustituir el objeto chat con el mismo jid no reejecuta el efecto.
  $effect(() => {
    const jid = activeJid;
    avatar = null;
    if (!jid || !native) return;
    const stop = subscribeChatAvatar(jid, (png) => { avatar = png; });
    void loadChatAvatar(jid);
    return stop;
  });

  let chatCalls = $state.raw<{ jid: string; calls: WaCall[] } | null>(null);
  $effect(() => {
    const jid = activeJid;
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
    const loaded = chatCalls?.jid === activeJid ? chatCalls : null;
    showChatCalls(activeJid, loaded ? callsInWindow(loaded.calls, store.messages, {
      loading: store.loadingFirst,
      failed: store.loadError,
      hasMore: store.nextBefore !== null,
      historical: store.historical,
    }) : []);
  });

  $effect(() => {
    const jid = activeJid;
    if (jid === lastVoiceJid) return;
    const previous = lastVoiceJid;
    lastVoiceJid = jid;
    searchOpen = false;
    voice.onChatChange(jid);
    if (previous) untrack(() => audioPlayer.stopForChat(previous));
  });
  $effect(() => {
    const jid = activeJid;
    if (!jid) return;
    return audioPlayer.setQueueFor(jid, () => store.messages);
  });
  $effect(() => {
    if (voice.active && activeChat) { const jid = activeChat.jid; untrack(() => void releaseSend(jid)); }
    if (voice.active) untrack(() => audioPlayer.stop());
  });

  onMount(() => {
    window.addEventListener('keydown', searchShortcut);
    window.addEventListener(CHAT_SEARCH_EVENT, onChatSearch);
    const stopVoice = panelVoice.attach();
    const stopStore = store.start();
    // Una llamada entrante calla el audio y corta el encadenado mientras suena.
    let ringing: ReturnType<typeof setTimeout> | undefined;
    const quiet = (value: boolean): void => {
      clearTimeout(ringing);
      audioPlayer.setAutoNext(!value);
      if (value) ringing = setTimeout(() => quiet(false), 90_000);
    };
    const stopRing = onIncomingCall(() => { quiet(true); audioPlayer.stop(); });
    const stopEnded = onCallEnded(() => quiet(false));
    const panel = rootEl;
    let stopWidth: (() => void) | undefined;
    if (panel) {
      const measure = (): void => { panelWidth = panel.getBoundingClientRect().width; };
      measure();
      if (typeof ResizeObserver !== 'undefined') {
        const observer = new ResizeObserver(measure);
        observer.observe(panel);
        stopWidth = () => observer.disconnect();
      }
    }
    return () => {
      stopWidth?.();
      stopRing();
      stopEnded();
      clearTimeout(ringing);
      if (lastVoiceJid) audioPlayer.stopForChat(lastVoiceJid);
      window.removeEventListener('keydown', searchShortcut);
      window.removeEventListener(CHAT_SEARCH_EVENT, onChatSearch);
      stopVoice();
      stopStore();
    };
  });
</script>

<div
  bind:this={rootEl}
  class="relative h-full min-h-0 min-w-0 w-full"
  role={twoPanels ? 'region' : undefined}
  aria-label={twoPanels ? panelLabel : undefined}
  data-panel={side}
  onpointerdowncapture={() => activatePanel(side)}
  onfocusin={() => activatePanel(side)}
>
<main
  aria-label="Conversación activa"
  hidden={!activeChat}
  aria-busy={activeChat !== null && !ready}
  data-active-panel={twoPanels ? (panelActive ? 'true' : 'false') : undefined}
  class="glass-main absolute inset-0 z-10 flex h-full min-h-0 min-w-0 text-on-surface"
>
  <div class="chat-panel-frame relative flex h-full min-h-0 min-w-0 flex-1">
  <div class="@container flex h-full min-h-0 min-w-0 flex-1 flex-col justify-between">
  {#if mediaUi.dragging && activeChat && ready && !readOnly
    && (mediaUi.dragChatJid === undefined || mediaUi.dragChatJid === chat.jid)}
    <DropOverlay name={chat.name} />
  {/if}
  {#if activeChat && ready}
    <div class="conversation-top z-20 {narrowPanel ? 'mx-gutter-md' : 'mx-gutter-lg'} mt-gutter-sm flex flex-col gap-gutter-xs">
      <header
        class="glass-float flex items-center justify-between rounded-full
          {narrowPanel ? 'gap-gutter-xs px-gutter-md' : 'gap-gutter-md px-gutter-lg'} py-gutter-sm"
      >
        <HeaderIdentity chat={chat} {avatar} status={statusText}
          online={store.presence.online === true && supportsOnlinePresence(chat.kind)} />
        <div class="flex shrink-0 items-center {narrowPanel ? 'gap-0.5' : 'gap-gutter-xs'}">
          {#if actions?.unarchive}
            <button
              type="button"
              onclick={() => requestUnarchive(chat.jid)}
              class="inline-flex min-h-9 items-center gap-gutter-xs rounded-full bg-primary
                px-gutter-lg py-gutter-xs font-label text-label-md text-on-primary shadow-sm
                transition-all duration-state-change hover:opacity-95 active:scale-95
                focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <Icon name="unarchive" class="h-[18px] w-[18px]" />
              <span>Desarchivar</span>
            </button>
          {:else}
            {#if actions?.videoCall && narrowPanel}
              <button type="button" title="Más" aria-label="Más" aria-haspopup="menu"
                aria-expanded={moreMenu !== null} onclick={openMore}
                class={ACTION_BUTTON_NARROW}>
                <Icon name="more_horiz" class="h-[19px] w-[19px]" />
              </button>
            {:else if actions?.videoCall}
              <button type="button" title="Videollamada" aria-label="Iniciar videollamada"
                onclick={() => void startCall()} class={ACTION_BUTTON}>
                <Icon name="videocam" class="h-[19px] w-[19px]" />
              </button>
              <button type="button" title="Llamada de voz" aria-label="Llamar por voz"
                onclick={() => void startCall()} class={ACTION_BUTTON}>
                <Icon name="call" class="h-[19px] w-[19px]" />
              </button>
            {/if}
            <button bind:this={searchButton} type="button" title="Buscar en este chat" aria-label="Buscar en este chat" aria-expanded={searchOpen} onclick={openSearch}
              class={narrowPanel ? ACTION_BUTTON_NARROW : ACTION_BUTTON}>
              <Icon name="search" class="h-[19px] w-[19px]" />
            </button>
            {#if actions?.media}
              <button type="button" title="Archivos multimedia compartidos"
                aria-label="Archivos multimedia compartidos"
                onclick={() => openChatMedia(chat.jid)} class={narrowPanel ? ACTION_BUTTON_NARROW : ACTION_BUTTON}>
                <Icon name="photo_library" class="h-[19px] w-[19px]" />
              </button>
            {/if}
          {/if}
          {#if twoPanels}
            <button
              type="button"
              title="Cerrar panel"
              aria-label="Cerrar panel"
              onclick={(event) => { event.preventDefault(); event.stopPropagation(); closePanel(side); }}
              class={narrowPanel ? ACTION_BUTTON_NARROW : ACTION_BUTTON}
            >
              <Icon name="close" class="h-[19px] w-[19px]" />
            </button>
          {/if}
        </div>
      </header>

      {#if callError}
        <p role="alert" class="glass-field mx-gutter-xs flex items-center justify-between gap-gutter-sm rounded-full px-gutter-md py-1 font-body text-body-sm text-error">
          <span data-private class="min-w-0 truncate">{callError}</span>
          <button type="button" aria-label="Descartar aviso" onclick={() => (callError = '')}
            class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-error hover:bg-error/15">
            <Icon name="close" class="h-4 w-4" />
          </button>
        </p>
      {/if}

      {#if searchOpen}
        {#key chat.jid}<ConversationSearch jid={chat.jid} inputId={searchInputId} active={panelActive} onclose={closeSearch} onjump={requestMessageJump} />{/key}
      {/if}
      {#if store.pinned}
        <div
          class="glass-field mx-gutter-md flex items-center justify-between gap-gutter-md
            rounded-full px-gutter-lg py-1.5"
        >
          <div class="flex min-w-0 items-center gap-gutter-sm">
            <Icon name="push_pin" class="h-4 w-4 text-primary" />
            <span class="shrink-0 font-label text-label-sm text-primary">Fijado:</span>
            <span data-private class="truncate font-body text-body-sm text-on-surface">{store.pinned.preview}</span>
          </div>
          <Icon name="chevron_right" class="h-4 w-4 text-on-surface-variant" />
        </div>
      {/if}
    </div>

    {#key chat.jid}
      <MessageList
        chatJid={chat.jid}
        messages={store.messages}
        chatName={chat.name}
        typing={store.presence.typing}
        typingBy={store.presence.typing_by}
        loading={store.loadingFirst}
        loadError={store.loadError}
        loadingOlder={store.loadingOlder}
        hasMore={store.nextBefore !== null}
        historical={store.historical}
        onrecent={() => void store.recent()}
        onaround={(id) => store.around(id)}
        onretrymessage={(message) => store.retryMessage(message)}
        isRetrying={(message) => store.isRetrying(message)}
        onretry={() => store.retryFirstPage()}
        onloadolder={() => void store.loadOlder()}
        onretryolder={() => store.retryOlder()}
        olderPhase={store.olderPhase}
        onreact={(message, emoji) => { if (editablePanel && !isReadOnlyKind(chat.kind)) store.react(message, emoji); }}
        onreply={(message) => { if (editablePanel) store.setReply(message); }}
        onstar={(message) => store.toggleStar(message)}
        {readOnly}
        bottomInset={undoInset}
      />
      {#if store.actionError}
        <div
          role="alert"
          class="mx-gutter-lg mb-gutter-xs flex items-center justify-between gap-gutter-sm
            rounded-2xl border border-error/40 bg-error-container/90 py-1 pl-gutter-md
            pr-gutter-xs text-on-error-container shadow-sm"
        >
          <span data-private class="min-w-0 flex-1 font-body text-body-sm text-pretty">
            {store.actionError}
          </span>
          <button
            type="button"
            aria-label="Descartar aviso"
            onclick={() => store.clearActionError()}
            class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full
              text-on-error-container transition-colors duration-state-change hover:bg-error/15"
          >
            <Icon name="close" class="h-4 w-4" />
          </button>
        </div>
      {/if}
      <MessageActionsLayer chatJid={chat.jid} messages={store.messages} reply={store.replyTo}
        pinnedId={store.pinned?.id ?? null} active={panelActive} />
      {#if messageSelection.active(chat.jid)}
        <SelectionBar {readOnly} active={panelActive} canForward={editablePanel} onstar={(message) => store.toggleStar(message)} getRoot={() => rootEl} />
      {:else if readOnly}
        <footer class="z-20 mx-gutter-lg mb-gutter-sm flex flex-col items-center gap-gutter-xs">
          <p
            class="glass-field w-full rounded-full px-gutter-lg py-gutter-sm text-center font-body
              text-body-sm text-on-surface-variant"
          >
            {!editablePanel ? 'Panel de solo lectura' : 'Solo lectura en esta app'}
          </p>
          {#if !SPLIT_WRITE && side === 'right'}
            <button
              type="button"
              aria-label="Escribir aquí"
              onclick={() => swapPanels()}
              class="inline-flex min-h-10 items-center gap-gutter-xs rounded-full bg-primary px-gutter-lg
                font-label text-label-md text-on-primary shadow-sm focus-visible:outline-2
                focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
              <Icon name="edit" class="h-4 w-4" />
              <span>Escribir aquí</span>
            </button>
          {/if}
        </footer>
      {:else}
        <div class="relative z-20">
          <UndoSendBar jid={chat.jid} onreserve={(height) => { undoReserve = height > 0 ? { jid: chat.jid, height } : null; }} />
          <Composer
            chatJid={chat.jid}
            chatKind={chat.kind}
            getRoot={() => rootEl}
            onundo={(event) => panelActive && isUndoShortcut(event, detectPlatform()) && undoSend(chat.jid)}
            initialDraft={store.getDraft(chat.jid)}
            reply={editingForChat ? null : store.replyTo}
            editing={editingForChat}
            onsaveedit={(text) => chatActions.saveEdit(text, chat.jid)}
            oncanceledit={() => chatActions.cancelEdit()}
            droppedFiles={droppedFor(chat.jid)}
            getDraft={() => store.getDraft(store.chat?.jid ?? '')}
            {voice}
            onchange={(value) => store.setDraft(chat.jid, value)}
            onsend={(text) => void store.send(text)}
            onsendmedia={(kind) => store.sendMedia(kind)}
            onsenddropped={(kind) => store.sendDropped(kind)}
            ondismissdropped={() => clearDropped(chat.jid)}
            onremoveattachment={(file) => store.removeAttachment(file)}
            ontyping={(typing) => store.setTyping(typing)}
            oncancelreply={() => store.setReply(null)}
          />
        </div>
      {/if}
    {/key}
  {/if}
  </div>
  {#if activeChat && ready && panelActive}
    <ConversationInfo selection={chat} />
  {/if}
  </div>
</main>
<ContextMenu open={moreMenu !== null} x={moreMenu?.x ?? 0} y={moreMenu?.y ?? 0}
  items={moreItems} label="Más opciones" onclose={() => (moreMenu = null)} />
</div>

<style>
  /* El panel de información decide si flota por el ancho de SU panel (@container).
     El contenedor es un envoltorio de conversación + información, no <main>, para
     no convertir main en bloque contenedor de elementos position: fixed ajenos. */
  .chat-panel-frame {
    container-type: inline-size;
  }
</style>
