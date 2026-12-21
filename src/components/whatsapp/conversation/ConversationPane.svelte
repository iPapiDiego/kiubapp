<script lang="ts">
  import { onMount } from 'svelte';
  import { detectPlatform, isTauriRuntime } from '../../../lib/platform';
  import { loadChatAvatar } from '../../../scripts/chat-avatar';
  import { requestUnarchive } from '../../../scripts/conversation-bus';
  import { createConversationController } from '../../../scripts/conversation-controller.svelte';
  import { conversationStatusText, isReadOnlyKind } from '../../../scripts/conversation-logic';
  import { clearDropped, mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import { initialsFor, supportsOnlinePresence } from '../../../scripts/chats-logic';
  import { createVoiceRecorder } from '../../../scripts/voice-recorder.svelte';
  import Icon from '../../ui/Icon.svelte';
  import Composer from './Composer.svelte';
  import MediaViewer from './MediaViewer.svelte';
  import MessageList from './MessageList.svelte';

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

  const chat = $derived(store.chat);
  const readOnly = $derived(chat !== null && isReadOnlyKind(chat.kind));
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

  $effect(() => {
    const jid = chat?.jid ?? null;
    if (jid === lastVoiceJid) return;
    lastVoiceJid = jid;
    voice.onChatChange(jid);
  });

  onMount(() => {
    const stopVoice = voice.attach();
    const stopStore = store.start();
    return () => {
      stopVoice();
      stopStore();
    };
  });
</script>

<main
  aria-label="Conversación activa"
  hidden={!chat}
  class="glass-main absolute inset-0 z-10 flex h-full min-h-0 min-w-0 flex-col justify-between
    text-on-surface"
>
  {#if mediaUi.dragging && chat && !readOnly}
    <div aria-live="polite" class="pointer-events-none absolute inset-4 z-50 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary glass-tint [--glass-tint-o:90%] [--glass-tint-color:var(--color-surface-container)] text-on-surface">Suelta los archivos para adjuntarlos</div>
  {/if}
  {#if chat}
    <div class="z-20 mx-gutter-lg mt-gutter-sm flex flex-col gap-gutter-xs">
      <header
        class="glass-float flex items-center justify-between gap-gutter-md rounded-full
          px-gutter-lg py-gutter-sm"
      >
        <div class="flex min-w-0 items-center gap-gutter-md">
          <div class="relative shrink-0">
            <div
              class="flex h-12 w-12 items-center justify-center overflow-hidden rounded-full
                border-2 border-glass-specular shadow-sm
                {chat.kind === 'group'
                  ? 'bg-primary-container text-on-primary-container'
                  : 'bg-secondary-container text-on-secondary-container'}"
            >
              {#if avatar}
                <img src={avatar} alt="" class="h-full w-full object-cover" />
              {:else}
                <span class="font-title text-title-md">{initialsFor(chat.name)}</span>
              {/if}
            </div>
            {#if store.presence.online && supportsOnlinePresence(chat.kind)}
              <span
                class="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-whatsapp-accent
                  border-2 border-surface-container-lowest"
                role="img"
                aria-label="En línea"
              ></span>
            {/if}
          </div>
          <div class="flex min-w-0 flex-col">
            <div class="flex items-center gap-gutter-xs">
              <h2 class="truncate font-title text-title-lg text-on-surface">{chat.name}</h2>
              {#if chat.kind !== 'channel'}
                <Icon name="verified_user" class="h-4 w-4 text-primary"
                  label="Cifrado de extremo a extremo" />
              {/if}
            </div>
            {#if statusText}
              <p class="truncate font-body text-body-sm text-primary">{statusText}</p>
            {/if}
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-gutter-xs">
          {#if chat.archived}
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
            {#if !readOnly}
              <button type="button" disabled title="Próximamente" aria-label="Iniciar videollamada"
                class={ACTION_BUTTON}>
                <Icon name="videocam" class="h-[19px] w-[19px]" />
              </button>
              <button type="button" disabled title="Próximamente" aria-label="Llamar por voz"
                class={ACTION_BUTTON}>
                <Icon name="call" class="h-[19px] w-[19px]" />
              </button>
            {/if}
            <button type="button" disabled title="Próximamente" aria-label="Buscar en este chat"
              class={ACTION_BUTTON}>
              <Icon name="search" class="h-[19px] w-[19px]" />
            </button>
            <button type="button" disabled title="Próximamente"
              aria-label="Archivos multimedia compartidos" class={ACTION_BUTTON}>
              <Icon name="photo_library" class="h-[19px] w-[19px]" />
            </button>
          {/if}
        </div>
      </header>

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
        messages={store.messages}
        chatName={chat.name}
        typing={store.presence.typing}
        loading={store.loadingFirst}
        loadError={store.loadError}
        loadingOlder={store.loadingOlder}
        hasMore={store.nextBefore !== null}
        onretry={() => store.retryFirstPage()}
        onloadolder={() => void store.loadOlder()}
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
      {#if readOnly}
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
          reply={store.replyTo}
          droppedFiles={mediaUi.dropped}
          {voice}
          onchange={(value) => store.setDraft(chat.jid, value)}
          onsend={(text) => void store.send(text)}
          onsendmedia={(kind) => store.sendMedia(kind)}
          onsenddropped={(kind) => store.sendDropped(kind)}
          ondismissdropped={clearDropped}
          ontyping={(typing) => store.setTyping(typing)}
          oncancelreply={() => store.setReply(null)}
        />
      {/if}
    {/key}
    <MediaViewer />
  {/if}
</main>
