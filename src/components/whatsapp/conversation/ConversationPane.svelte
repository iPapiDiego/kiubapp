<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { audioPlayer } from '../../../scripts/audio-player';
  import { onCallEnded, onIncomingCall } from '../../../scripts/f5-data';
  import { detectPlatform, isTauriRuntime } from '../../../lib/platform';
  import { callsInWindow, officialCallError } from '../../../scripts/call-log';
  import { showChatCalls } from '../../../scripts/chat-calls';
  import { loadChatAvatar } from '../../../scripts/chat-avatar';
  import { requestMessageJump, requestUnarchive } from '../../../scripts/conversation-bus';
  import { createConversationController } from '../../../scripts/conversation-controller.svelte';
  import { conversationHeaderActions } from '../../../scripts/conversation-header';
  import { conversationStatusText, isReadOnlyKind } from '../../../scripts/conversation-logic';
  import { openChatMedia } from '../../../scripts/conversation-media-link';
  import { clearDropped, mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import { openOfficialCall } from '../../../scripts/f5-data';
  import { loadChatCalls, onCallLog } from '../../../scripts/f5-data';
  import type { WaCall } from '../../../types/wa';
  import { supportsOnlinePresence } from '../../../scripts/chats-logic';
  import { createVoiceRecorder } from '../../../scripts/voice-recorder.svelte';
  import Icon from '../../ui/Icon.svelte';
  import ConversationInfo from '../info/ConversationInfo.svelte';
  import HeaderIdentity from '../info/HeaderIdentity.svelte';
  import { chatActions } from '../../../scripts/chat-actions.svelte';
  import Composer from './Composer.svelte';
  import ConversationSearch from './ConversationSearch.svelte';
  import DropOverlay from './DropOverlay.svelte';
  import MediaViewer from './MediaViewer.svelte';
  import { CHAT_SEARCH_EVENT } from '../info/panel-actions';
  import MessageList from './MessageList.svelte';
  import MessageActionsLayer from './MessageActionsLayer.svelte';
  import SelectionBar from './SelectionBar.svelte';
  import { messageSelection } from '../../../scripts/message-selection.svelte';

  const ACTION_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center '
    + 'rounded-full text-on-surface disabled:cursor-default';

  const native = isTauriRuntime();
  const store = createConversationController(native);
  const voice = createVoiceRecorder({
    native,
    platform: detectPlatform(),
    getMessages: () => store.messages,
    setMessages: (list) => store.setMessages(list),
    getReply: () => store.replyTo,
    clearReply: () => store.setReply(null),
    scheduleDemo: (id, jid) => store.scheduleDemoVoice(id, jid),
  });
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
  function openSearch(): void { searchOpen = true; void tick().then(() => document.querySelector<HTMLInputElement>('#chat-search')?.focus()); }
  function closeSearch(): void { searchOpen = false; void tick().then(() => searchButton?.focus()); }
  function searchShortcut(event: KeyboardEvent): void {
    const modifier = detectPlatform() === 'macos' ? event.metaKey : event.ctrlKey;
    const view = document.querySelector<HTMLElement>('#chats-view');
    const area = document.querySelector<HTMLElement>('#shell-content-area');
    if (chat && !view?.hidden && !area?.hidden && modifier && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'f') {
      event.preventDefault(); openSearch();
    }
  }

  const chat = $derived(store.chat);
  const readOnly = $derived(chat !== null && isReadOnlyKind(chat.kind));
  // Primer fotograma tras cambiar de chat: hueco vacío, nunca la conversación anterior.
  const ready = $derived(chat !== null && store.painted);
  const actions = $derived(chat ? conversationHeaderActions(chat) : null);
  const statusText = $derived(
    chat ? conversationStatusText(chat.kind, store.presence) : '',
  );

  $effect(() => {
    const active = store.chat;
    avatar = null;
    if (!active || !native) return;
    let alive = true;
    void loadChatAvatar(active.jid).then((png) => {
      if (alive && png) avatar = png;
    });
    return () => { alive = false; };
  });

  $effect(() => {
    const empty = document.querySelector<HTMLElement>('#empty-conversation');
    if (empty) empty.hidden = chat !== null;
  });

  let chatCalls = $state.raw<{ jid: string; calls: WaCall[] } | null>(null);
  const callsJid = $derived(chat?.jid ?? null);
  $effect(() => {
    const jid = callsJid;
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
    const loaded = chatCalls?.jid === callsJid ? chatCalls : null;
    showChatCalls(callsJid, loaded ? callsInWindow(loaded.calls, store.messages, {
      loading: store.loadingFirst,
      failed: store.loadError,
      hasMore: store.nextBefore !== null,
      historical: store.historical,
    }) : []);
  });

  $effect(() => {
    const jid = chat?.jid ?? null;
    if (jid === lastVoiceJid) return;
    lastVoiceJid = jid;
    searchOpen = false;
    voice.onChatChange(jid);
    untrack(() => audioPlayer.stop());
  });
  $effect(() => {
    if (voice.active) untrack(() => audioPlayer.stop());
  });

  onMount(() => {
    window.addEventListener('keydown', searchShortcut);
    window.addEventListener(CHAT_SEARCH_EVENT, openSearch);
    const stopVoice = voice.attach();
    const stopStore = store.start();
    audioPlayer.setQueue(() => store.messages);
    // Una llamada entrante calla el audio y corta el encadenado mientras suena.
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
      audioPlayer.stop();
      window.removeEventListener('keydown', searchShortcut);
      window.removeEventListener(CHAT_SEARCH_EVENT, openSearch);
      stopVoice();
      stopStore();
    };
  });
</script>

<main
  aria-label="Conversación activa"
  hidden={!chat}
  aria-busy={chat !== null && !ready}
  class="glass-main absolute inset-0 z-10 flex h-full min-h-0 min-w-0 text-on-surface"
>
  <div class="flex h-full min-h-0 min-w-0 flex-1 flex-col justify-between">
  {#if mediaUi.dragging && chat && ready && !readOnly}
    <DropOverlay name={chat.name} />
  {/if}
  {#if chat && ready}
    <div class="conversation-top z-20 mx-gutter-lg mt-gutter-sm flex flex-col gap-gutter-xs">
      <header
        class="glass-float flex items-center justify-between gap-gutter-md rounded-full
          px-gutter-lg py-gutter-sm"
      >
        <HeaderIdentity {chat} {avatar} status={statusText}
          online={store.presence.online === true && supportsOnlinePresence(chat.kind)} />
        <div class="flex shrink-0 items-center gap-gutter-xs">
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
            {#if actions?.videoCall}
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
              class={ACTION_BUTTON}>
              <Icon name="search" class="h-[19px] w-[19px]" />
            </button>
            {#if actions?.media}
              <button type="button" title="Archivos multimedia compartidos"
                aria-label="Archivos multimedia compartidos"
                onclick={() => openChatMedia(chat.jid)} class={ACTION_BUTTON}>
                <Icon name="photo_library" class="h-[19px] w-[19px]" />
              </button>
            {/if}
          {/if}
        </div>
      </header>

      {#if callError}
        <p role="alert" class="glass-field mx-gutter-xs flex items-center justify-between gap-gutter-sm rounded-full px-gutter-md py-1 font-body text-body-sm text-error">
          <span class="min-w-0 truncate">{callError}</span>
          <button type="button" aria-label="Descartar aviso" onclick={() => (callError = '')}
            class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-error hover:bg-error/15">
            <Icon name="close" class="h-4 w-4" />
          </button>
        </p>
      {/if}

      {#if searchOpen}
        {#key chat.jid}<ConversationSearch jid={chat.jid} onclose={closeSearch} onjump={requestMessageJump} />{/key}
      {/if}
      {#if store.pinned}
        <div
          class="glass-field mx-gutter-md flex items-center justify-between gap-gutter-md
            rounded-full px-gutter-lg py-1.5"
        >
          <div class="flex min-w-0 items-center gap-gutter-sm">
            <Icon name="push_pin" class="h-4 w-4 text-primary" />
            <span class="shrink-0 font-label text-label-sm text-primary">Fijado:</span>
            <span class="truncate font-body text-body-sm text-on-surface">{store.pinned.preview}</span>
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
        onreact={(message, emoji) => store.react(message, emoji)}
        onreply={(message) => store.setReply(message)}
        onstar={(message) => store.toggleStar(message)}
        {readOnly}
      />
      {#if store.actionError}
        <div
          role="alert"
          class="mx-gutter-lg mb-gutter-xs flex items-center justify-between gap-gutter-sm
            rounded-2xl border border-error/40 bg-error-container/90 py-1 pl-gutter-md
            pr-gutter-xs text-on-error-container shadow-sm"
        >
          <span class="min-w-0 flex-1 font-body text-body-sm text-pretty">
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
        pinnedId={store.pinned?.id ?? null} />
      {#if messageSelection.active(chat.jid)}
        <SelectionBar {readOnly} onstar={(message) => store.toggleStar(message)} />
      {:else if readOnly}
        <footer class="z-20 mx-gutter-lg mb-gutter-sm">
          <p
            class="glass-field rounded-full px-gutter-lg py-gutter-sm text-center font-body
              text-body-sm text-on-surface-variant"
          >
            Solo lectura en esta app
          </p>
        </footer>
      {:else}
        <Composer
          initialDraft={store.getDraft(chat.jid)}
          reply={chatActions.editing ? null : store.replyTo}
          editing={chatActions.editing}
          onsaveedit={(text) => chatActions.saveEdit(text)}
          oncanceledit={() => chatActions.cancelEdit()}
          droppedFiles={mediaUi.dropped}
          getDraft={() => store.getDraft(store.chat?.jid ?? '')}
          {voice}
          onchange={(value) => store.setDraft(chat.jid, value)}
          onsend={(text) => void store.send(text)}
          onsendmedia={(kind) => store.sendMedia(kind)}
          onsenddropped={(kind) => store.sendDropped(kind)}
          ondismissdropped={clearDropped}
          onremoveattachment={(file) => store.removeAttachment(file)}
          ontyping={(typing) => store.setTyping(typing)}
          oncancelreply={() => store.setReply(null)}
        />
      {/if}
    {/key}
    <MediaViewer />
  {/if}
  </div>
  {#if chat && ready}
    <ConversationInfo selection={chat} />
  {/if}
</main>
