<script lang="ts">
  import { onMount } from 'svelte';
  import { detectPlatform, isTauriRuntime } from '../../../lib/platform';
  import callIcon from '../../../assets/icons/call.svg?raw';
  import searchIcon from '../../../assets/icons/search.svg?raw';
  import galleryIcon from '../../../assets/icons/perm_media.svg?raw';
  import { loadChatAvatar } from '../../../scripts/chat-avatar';
  import { createConversationController } from '../../../scripts/conversation-controller.svelte';
  import { conversationStatusText, isReadOnlyKind } from '../../../scripts/conversation-logic';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import { initialsFor, supportsOnlinePresence } from '../../../scripts/chats-logic';
  import { createVoiceRecorder } from '../../../scripts/voice-recorder.svelte';
  import Composer from './Composer.svelte';
  import MediaViewer from './MediaViewer.svelte';
  import MessageList from './MessageList.svelte';

  const ICON = {
    verified: 'M12 1 3 5v6c0 5.55 3.84 10.74 9 12 5.16-1.26 9-6.45 9-12V5l-9-4zm-2 '
      + '16-4-4 1.41-1.41L10 14.17l6.59-6.59L18 9l-8 8z',
    pin: 'M16 9V4h1c.55 0 1-.45 1-1s-.45-1-1-1H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 '
      + '1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z',
    next: 'M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z',
    video:
      'M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 '
      + '1-.45 1-1v-3.5l4 4v-11l-4 4z',
    close:
      'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 '
      + '17.59 19 19 17.59 13.41 12z',
  };
  const ACTION_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'border border-glass-specular/90 bg-surface-container-lowest/65 text-on-surface shadow-sm '
    + 'backdrop-blur-2xl disabled:cursor-default';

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
  class="absolute inset-0 z-10 flex h-full min-h-0 min-w-0 flex-col justify-between
    bg-surface-container-lowest/15 text-on-surface backdrop-blur-md"
>
  {#if chat}
    <div class="z-20 mx-gutter-lg mt-gutter-lg flex flex-col gap-gutter-xs">
      <header
        class="flex items-center justify-between gap-gutter-md rounded-full border
          border-glass-specular bg-surface-container-lowest/65 px-gutter-lg py-gutter-sm
          shadow-lg ring-1 ring-glass-specular/60 backdrop-blur-2xl"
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
                <span
                  class="inline-flex shrink-0 text-primary [&>svg]:h-4 [&>svg]:w-4"
                  role="img"
                  aria-label="Cifrado de extremo a extremo"
                >
                  <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d={ICON.verified} />
                  </svg>
                </span>
              {/if}
            </div>
            {#if statusText}
              <p class="truncate font-body text-body-sm text-primary">{statusText}</p>
            {/if}
          </div>
        </div>
        <div class="flex shrink-0 items-center gap-gutter-xs">
          {#if !readOnly}
            <button type="button" disabled title="Próximamente" aria-label="Iniciar videollamada"
              class={ACTION_BUTTON}>
              <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d={ICON.video} /></svg>
            </button>
            <button type="button" disabled title="Próximamente" aria-label="Llamar por voz"
              class={ACTION_BUTTON}>
              <span class="inline-flex h-5 w-5 [&>svg]:h-full [&>svg]:w-full"
                aria-hidden="true">{@html callIcon}</span>
            </button>
          {/if}
          <button type="button" disabled title="Próximamente" aria-label="Buscar en este chat"
            class={ACTION_BUTTON}>
            <span class="inline-flex h-5 w-5 [&>svg]:h-full [&>svg]:w-full"
              aria-hidden="true">{@html searchIcon}</span>
          </button>
          <button type="button" disabled title="Próximamente"
            aria-label="Archivos multimedia compartidos" class={ACTION_BUTTON}>
            <span class="inline-flex h-5 w-5 [&>svg]:h-full [&>svg]:w-full"
              aria-hidden="true">{@html galleryIcon}</span>
          </button>
        </div>
      </header>

      {#if store.pinned}
        <div
          class="mx-gutter-md flex items-center justify-between gap-gutter-md rounded-full
            border border-glass-specular/85 bg-surface-container-lowest/55 px-gutter-lg py-1.5
            shadow-sm backdrop-blur-xl"
        >
          <div class="flex min-w-0 items-center gap-gutter-sm">
            <span class="inline-flex shrink-0 text-primary [&>svg]:h-4 [&>svg]:w-4"
              aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="currentColor"><path d={ICON.pin} /></svg>
            </span>
            <span class="shrink-0 font-label text-label-sm text-primary">Fijado:</span>
            <span class="truncate font-body text-body-sm text-on-surface">{store.pinned}</span>
          </div>
          <span class="inline-flex shrink-0 text-on-surface-variant [&>svg]:h-4 [&>svg]:w-4"
            aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d={ICON.next} /></svg>
          </span>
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
            pr-gutter-xs text-on-error-container shadow-sm backdrop-blur-xl"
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
            <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={ICON.close} />
            </svg>
          </button>
        </div>
      {/if}
      {#if readOnly}
        <footer class="z-20 mx-gutter-lg mb-gutter-lg">
          <p
            class="rounded-full border border-glass-specular/70 bg-surface-container-lowest/55
              px-gutter-lg py-gutter-sm text-center font-body text-body-sm
              text-on-surface-variant shadow-sm backdrop-blur-xl"
          >
            Solo lectura en esta app
          </p>
        </footer>
      {:else}
        <Composer
          initialDraft={store.getDraft(chat.jid)}
          reply={store.replyTo}
          droppedCount={mediaUi.dropped}
          {voice}
          onchange={(value) => store.setDraft(chat.jid, value)}
          onsend={(text) => void store.send(text)}
          onsendmedia={(kind) => store.sendMedia(kind)}
          onsenddropped={(kind) => store.sendDropped(kind)}
          ondismissdropped={() => { mediaUi.dropped = 0; }}
          ontyping={(typing) => store.setTyping(typing)}
          oncancelreply={() => store.setReply(null)}
        />
      {/if}
    {/key}
    <MediaViewer />
  {/if}
</main>
