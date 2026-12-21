<script lang="ts">
  import type { WaStatusGroup, WaStatusItem } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { loadChatAvatar } from '../../../scripts/chat-avatar';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import type { StatusContentPhase } from '../../../scripts/status-logic';
  import { initialsFor } from '../../../scripts/chats-logic';
  import { formatStatusDate, statusPreviewDataUrl, statusTime, shortName } from './status-helpers';

  interface Props {
    group: WaStatusGroup;
    item: WaStatusItem;
    index: number;
    total: number;
    paused: boolean;
    phase: StatusContentPhase;
    progress: number;
    mediaUrl: string | null;
    mediaThumb: string | null;
    replyText: string;
    replyStatus: string;
    sending: boolean;
    now: number;
    onready: () => void;
    onerror: () => void;
    onretry: () => void;
    onduration: (ms: number) => void;
    ontime: (ms: number) => void;
    onended: () => void;
    onpause: () => void;
    onreact: () => void;
    onreply: () => void;
  }

  let {
    group,
    item,
    index,
    total,
    paused,
    phase,
    progress,
    mediaUrl,
    mediaThumb,
    replyText = $bindable(),
    replyStatus,
    sending,
    now,
    onready,
    onerror,
    onretry,
    onduration,
    ontime,
    onended,
    onpause,
    onreact,
    onreply,
  }: Props = $props();

  const ICON = {
    pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
    play: 'M8 5v14l11-7z',
    volume: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 '
      + '2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 '
      + '7-8.77s-2.99-7.86-7-8.77z',
    volumeOff: 'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63z'
      + 'm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-'
      + '8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.'
      + '52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 '
      + '4 9.91 6.09 12 8.18V4z',
    heart: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 '
      + '4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 '
      + '11.54L12 21.35z',
    send: 'M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z',
  };

  const native = isTauriRuntime();
  let avatar = $state<string | null>(null);
  let videoEl = $state<HTMLVideoElement | null>(null);
  let muted = $state(false);

  const isText = $derived(item.kind === 'text');
  const caption = $derived(item.text ?? '');
  const meta = $derived(`${formatStatusDate(item.timestamp, now)} · ${index + 1} de ${total}`);
  const demoPreview = $derived(!native && !isText ? statusPreviewDataUrl(item) : null);
  const imageSource = $derived(
    item.kind === 'image' ? (native ? mediaUrl : (mediaUrl ?? demoPreview)) : null,
  );
  const downloadPercent = $derived(mediaUi.progress[item.id]?.percent ?? 0);

  $effect(() => {
    const jid = group.jid;
    avatar = null;
    let active = true;
    void loadChatAvatar(jid).then((png) => {
      if (active && png) avatar = png;
    });
    return () => {
      active = false;
    };
  });

  $effect(() => {
    void item.id;
    muted = false;
  });

  $effect(() => {
    if (videoEl) videoEl.muted = muted;
  });

  async function startPlayback(el: HTMLVideoElement): Promise<void> {
    if (paused) return;
    try {
      await el.play();
    } catch {
      if (!el.muted) {
        el.muted = true;
        muted = true;
        try {
          await el.play();
        } catch {
          // El navegador bloqueó también la reproducción silenciada.
        }
      }
    }
  }

  $effect(() => {
    const el = videoEl;
    const url = mediaUrl;
    if (!el || !url) return;
    if (paused) {
      el.pause();
      return;
    }
    void startPlayback(el);
  });

  function handleMetadata(): void {
    const duration = videoEl?.duration;
    if (Number.isFinite(duration) && duration && duration > 0) {
      onduration(Math.round(duration * 1000));
    }
  }

  function handleTimeUpdate(): void {
    const current = videoEl?.currentTime;
    if (Number.isFinite(current) && current !== undefined && current >= 0) {
      ontime(Math.round(current * 1000));
    }
  }

  function handleCanPlay(): void {
    onready();
  }

  function handleEnded(): void {
    onended();
  }

  function handleVolumeChange(): void {
    if (videoEl) muted = videoEl.muted;
  }

  function toggleSound(): void {
    const next = !muted;
    muted = next;
    const el = videoEl;
    if (!el) return;
    el.muted = next;
    if (!next && !paused) void el.play().catch(() => {});
  }
</script>

<main class="flex h-full min-h-0 min-w-0 flex-col bg-surface-container-lowest/20 backdrop-blur-md">
  <div class="flex items-center gap-1 px-gutter-xl pt-gutter-lg" aria-hidden="true">
    {#each Array(total) as _, i (i)}
      <span class="h-1 flex-1 overflow-hidden rounded-full bg-on-surface-variant/25">
        <span
          class="block h-full rounded-full bg-primary transition-[width] duration-100 ease-linear"
          style={`width: ${i < index ? 100 : i === index ? Math.min(100, progress * 100) : 0}%`}
        ></span>
      </span>
    {/each}
  </div>

  <header class="flex items-center justify-between gap-gutter-md px-gutter-xl py-gutter-md">
    <div class="flex min-w-0 items-center gap-gutter-md">
      <span
        class="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full
          border-2 border-glass-specular bg-primary-container font-title text-title-md
          text-on-primary-container shadow-sm"
        aria-hidden="true"
      >
        {#if avatar}
          <img src={avatar} alt="" class="h-full w-full object-cover" />
        {:else}
          {initialsFor(group.name)}
        {/if}
      </span>
      <div class="min-w-0">
        <h2 class="truncate font-title text-title-lg text-on-surface">{group.name}</h2>
        <p class="truncate text-body-sm text-on-surface-variant">{meta}</p>
      </div>
    </div>
    <div class="flex shrink-0 items-center gap-gutter-xs">
      <button
        type="button"
        aria-label={paused ? 'Reanudar estado' : 'Pausar estado'}
        title={paused ? 'Reanudar' : 'Pausar'}
        onclick={onpause}
        class="inline-flex h-9 w-9 items-center justify-center rounded-full border
          border-glass-specular/90 bg-surface-container-lowest/65 text-on-surface shadow-sm
          backdrop-blur-xl hover:bg-surface-container-lowest/90"
      >
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={paused ? ICON.play : ICON.pause} />
        </svg>
      </button>
      <button
        type="button"
        aria-label={muted ? 'Activar sonido' : 'Silenciar sonido'}
        title={item.kind === 'video' ? (muted ? 'Activar sonido' : 'Silenciar sonido') : 'Solo vídeos'}
        disabled={item.kind !== 'video'}
        onclick={toggleSound}
        class="inline-flex h-9 w-9 items-center justify-center rounded-full border
          border-glass-specular/90 bg-surface-container-lowest/65 text-on-surface shadow-sm
          backdrop-blur-xl hover:bg-surface-container-lowest/90 disabled:opacity-50"
      >
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={muted || item.kind !== 'video' ? ICON.volumeOff : ICON.volume} />
        </svg>
      </button>
    </div>
  </header>

  <div
    class="relative flex min-h-0 flex-1 items-center justify-center px-gutter-xl py-gutter-md"
  >
    {#if isText}
      <div
        class="flex aspect-[4/3] max-h-full w-full max-w-lg flex-col justify-center rounded-2xl
          border border-glass-specular p-gutter-xl text-center shadow-lg"
        style={`background-color: ${item.background ?? 'var(--color-primary)'};`}
      >
        <p class="text-headline-md font-title text-white">{caption}</p>
        <span class="sr-only">Publicado a las {statusTime(item.timestamp)}</span>
      </div>
    {:else if phase === 'error'}
      <div
        role="alert"
        class="flex max-h-full w-full max-w-sm flex-col items-center gap-gutter-sm
          rounded-2xl border border-glass-specular/80 bg-surface-container-lowest/65
          p-gutter-lg text-center shadow-md backdrop-blur-xl"
      >
        <svg class="h-10 w-10 text-error" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path
            d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5
              13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z"
          />
        </svg>
        <p class="font-body text-body-md text-on-surface">No se pudo cargar este estado</p>
        <button
          type="button"
          onclick={onretry}
          class="rounded-full border border-glass-specular/80 bg-surface-container-lowest
            px-gutter-md py-gutter-xs font-label text-label-sm text-primary shadow-sm
            hover:bg-surface-container-high"
        >Reintentar</button>
      </div>
    {:else}
      <div class="relative flex h-full w-full items-center justify-center">
        {#if item.kind === 'video' && native && mediaUrl}
          <video
            bind:this={videoEl}
            src={mediaUrl}
            poster={mediaThumb ?? undefined}
            playsinline
            preload="metadata"
            onloadedmetadata={handleMetadata}
            oncanplay={handleCanPlay}
            ontimeupdate={handleTimeUpdate}
            onended={handleEnded}
            onerror={() => onerror()}
            onvolumechange={handleVolumeChange}
            aria-label={caption || 'Vídeo del estado'}
            class="max-h-full max-w-full rounded-2xl bg-scrim object-contain
              {phase === 'ready' ? 'opacity-100' : 'opacity-0'}"
          ></video>
        {:else if imageSource}
          <img
            src={imageSource}
            alt={caption || 'Estado'}
            onload={() => onready()}
            onerror={() => onerror()}
            class="max-h-full max-w-full rounded-2xl object-contain
              {phase === 'ready' ? 'opacity-100' : 'opacity-0'}"
          />
        {:else if demoPreview}
          <img
            src={demoPreview}
            alt={caption || 'Estado'}
            class="max-h-full max-w-full rounded-2xl object-contain"
          />
          {#if item.kind === 'video'}
            <span class="absolute inset-0 flex items-center justify-center" aria-hidden="true">
              <span
                class="inline-flex h-14 w-14 items-center justify-center rounded-full
                  bg-surface-container-lowest/90 text-primary shadow-md"
              >
                <svg class="h-8 w-8" viewBox="0 0 24 24" fill="currentColor">
                  <path d={ICON.play} />
                </svg>
              </span>
            </span>
          {/if}
        {/if}
        {#if phase !== 'ready'}
          {#if mediaThumb}
            <img
              src={mediaThumb}
              alt=""
              aria-hidden="true"
              class="pointer-events-none absolute inset-0 m-auto max-h-full max-w-full scale-105
                rounded-2xl object-contain opacity-60 blur-2xl"
            />
          {:else}
            <div
              class="pointer-events-none absolute inset-0 m-auto h-56 w-36 rounded-2xl
                bg-surface-container-high/60 opacity-60 blur-2xl motion-safe:animate-pulse"
              aria-hidden="true"
            ></div>
          {/if}
          <div
            role="status"
            aria-live="polite"
            class="absolute inset-0 flex flex-col items-center justify-center gap-gutter-sm
              rounded-2xl bg-surface-container-lowest/35 backdrop-blur-sm"
          >
            <span
              class="h-9 w-9 rounded-full border-2 border-primary/60 border-t-transparent
                motion-safe:animate-spin"
              aria-hidden="true"
            ></span>
            <span class="font-body text-body-sm text-on-surface tabular-nums">
              {downloadPercent > 0 ? `Descargando… ${downloadPercent}%` : 'Cargando…'}
            </span>
            {#if downloadPercent > 0}
              <span class="block h-1 w-28 overflow-hidden rounded-full bg-surface-container-high">
                <span class="block h-full bg-primary" style={`width: ${downloadPercent}%`}></span>
              </span>
            {/if}
          </div>
        {/if}
      </div>
    {/if}
  </div>

  {#if !isText && caption}
    <p
      class="max-h-20 shrink-0 overflow-y-auto px-gutter-xl pb-gutter-xs text-center font-body
        text-body-sm text-on-surface"
    >
      {caption}
    </p>
  {/if}

  {#if replyStatus}
    <p role="status" aria-live="polite" class="px-gutter-xl pb-gutter-xs text-body-sm text-primary">
      {replyStatus}
    </p>
  {/if}
  <form
    onsubmit={(event) => {
      event.preventDefault();
      onreply();
    }}
    class="mx-gutter-xl mb-gutter-xl flex items-center gap-gutter-sm rounded-full border
      border-glass-specular/90 bg-surface-container-lowest/55 px-gutter-md py-gutter-xs shadow-sm
      backdrop-blur-xl transition-colors duration-state-change focus-within:border-primary/45"
  >
    <button
      type="button"
      aria-label="Reaccionar con corazón"
      title="Reaccionar con corazón"
      onclick={onreact}
      disabled={sending}
      class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-error
        hover:bg-error-container/50 disabled:opacity-50"
    >
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.heart} />
      </svg>
    </button>
    <input
      type="text"
      aria-label={`Responder al estado de ${group.name}`}
      placeholder={`Responder a ${shortName(group.name)}…`}
      bind:value={replyText}
      class="min-w-0 flex-1 border-none bg-transparent p-0 font-body text-body-md
        text-on-surface placeholder:text-on-surface-variant focus-visible:outline-none"
    />
    <button
      type="submit"
      aria-label="Enviar respuesta"
      disabled={sending || replyText.trim().length === 0}
      class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary
        text-on-primary shadow-sm transition-opacity hover:opacity-95 disabled:opacity-50"
    >
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.send} />
      </svg>
    </button>
  </form>
</main>
