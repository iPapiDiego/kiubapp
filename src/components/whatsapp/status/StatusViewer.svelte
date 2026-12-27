<script lang="ts">
  import type { WaStatusGroup, WaStatusItem } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { loadChatAvatar, subscribeChatAvatar } from '../../../scripts/chat-avatar';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import type { StatusContentPhase } from '../../../scripts/status-logic';
  import { initialsFor } from '../../../scripts/chats-logic';
  import { formatStatusDate, statusPreviewDataUrl, statusTime, shortName } from './status-helpers';
  import { playStatusEnter, type StatusOriginRect } from '../../../scripts/status-transition';
  import Icon from '../../ui/Icon.svelte';
  import StatusBackButton from './StatusBackButton.svelte';
  import { slideIn } from '../../ui/motion';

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
    /** Abierto desde un chat: vuelve a él y entra desde esa foto. */
    onback?: () => void;
    enterFrom?: StatusOriginRect | null;
    enterKey?: number;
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
    onback,
    enterFrom = null,
    enterKey = 0,
  }: Props = $props();

  const native = isTauriRuntime();
  let surface = $state<HTMLElement | null>(null);
  let avatar = $state<string | null>(null);
  let videoEl = $state<HTMLVideoElement | null>(null);
  let muted = $state(false);
  let mediaAspect = $state(0);

  const isText = $derived(item.kind === 'text');
  const caption = $derived(item.text ?? '');
  const meta = $derived(`${formatStatusDate(item.timestamp, now)} · ${index + 1} de ${total}`);
  const demoPreview = $derived(!native && !isText ? statusPreviewDataUrl(item) : null);
  const imageSource = $derived(
    item.kind === 'image' ? (native ? mediaUrl : (mediaUrl ?? demoPreview)) : null,
  );
  const downloadPercent = $derived(mediaUi.progress[item.id]?.percent ?? 0);
  const mediaRatio = $derived(mediaAspect > 0 ? mediaAspect : 4 / 3);
  const mediaCardStyle = $derived(`width: min(100%, calc(52vh * ${mediaRatio} + 26px));`);

  let avatarJid: string | null = null;
  $effect(() => {
    const jid = group.jid;
    if (jid !== avatarJid) {
      avatarJid = jid;
      avatar = null;
    }
    let active = true;
    const stop = subscribeChatAvatar(jid, (png) => {
      if (active) avatar = png;
    });
    void loadChatAvatar(jid);
    return () => {
      active = false;
      stop();
    };
  });

  // Entrada corta desde la foto del chat; solo transform y opacity, sin animar con reducir movimiento.
  let playedEnter = '';
  $effect(() => {
    const node = surface;
    const origin = enterFrom;
    if (!node || !origin || !enterKey) return;
    const stamp = `${enterKey}:${group.jid}`;
    if (playedEnter === stamp) return;
    playedEnter = stamp;
    playStatusEnter(node, origin);
  });

  let stage = $state<HTMLElement | null>(null);
  let shownId = '';
  let shownIndex = 0;

  // Paso entre historias: no se anima la primera ni retrasa el temporizador.
  $effect(() => {
    const id = item.id;
    const at = index;
    if (!stage || id === shownId) return;
    const first = shownId === '';
    const direction = at < shownIndex ? -1 : 1;
    shownId = id;
    shownIndex = at;
    if (first) return;
    const animation = slideIn(stage, direction);
    return () => animation?.cancel();
  });

  $effect(() => {
    void item.id;
    muted = false;
    mediaAspect = 0;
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

  function setMediaSize(width: number, height: number): void {
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      mediaAspect = width / height;
    }
  }

  function handleMetadata(): void {
    const duration = videoEl?.duration;
    if (Number.isFinite(duration) && duration && duration > 0) {
      onduration(Math.round(duration * 1000));
    }
    setMediaSize(videoEl?.videoWidth ?? 0, videoEl?.videoHeight ?? 0);
  }

  function handleImageLoad(event: Event): void {
    const element = event.currentTarget as HTMLImageElement | null;
    if (element) setMediaSize(element.naturalWidth, element.naturalHeight);
    onready();
  }

  function handleDemoImageLoad(event: Event): void {
    const element = event.currentTarget as HTMLImageElement | null;
    if (element) setMediaSize(element.naturalWidth, element.naturalHeight);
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

<main bind:this={surface} class="glass-main flex h-full min-h-0 min-w-0 flex-col">
  <header
    data-window-corner
    class="glass-bar flex flex-col gap-gutter-md border-b border-glass-specular/60
      px-gutter-xl py-gutter-lg"
  >
    <div class="flex items-center gap-gutter-sm" aria-hidden="true">
      {#each Array(total) as _, i (i)}
        <span
          class="h-1.5 flex-1 overflow-hidden rounded-full border border-outline/70
            bg-on-surface/40"
        >
          <span
            class="block h-full w-full rounded-full bg-primary transition-transform duration-100
              ease-linear motion-reduce:transition-none"
            style={`transform: translateX(${(i < index ? 100 : i === index ? Math.min(100, progress * 100) : 0) - 100}%)`}
          ></span>
        </span>
      {/each}
    </div>

    <div class="flex items-center justify-between gap-gutter-md">
      <div class="flex min-w-0 items-center gap-gutter-md">
        <span
          data-private
          class="status-avatar flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-full
            border-2 border-glass-specular bg-primary-container font-title text-title-md
            text-on-primary-container shadow-sm"
          aria-hidden="true"
        >
          {#if avatar}
            <img src={avatar} alt="" data-private class="h-full w-full object-cover" />
          {:else}
            {initialsFor(group.name)}
          {/if}
        </span>
        <div class="min-w-0" data-private>
          <h2 class="truncate font-headline text-headline-md text-on-surface">{group.name}</h2>
          <p class="truncate text-body-sm text-on-surface-variant">{meta}</p>
        </div>
      </div>
      <div class="flex shrink-0 items-center gap-gutter-sm">
        {#if onback}
          <StatusBackButton onback={onback} />
        {/if}
        <button
          type="button"
          aria-label={paused ? 'Reanudar estado' : 'Pausar estado'}
          title={paused ? 'Reanudar' : 'Pausar'}
          onclick={onpause}
          class="glass-button inline-flex h-9 w-9 items-center justify-center rounded-full
            text-on-surface transition-all duration-state-change active:scale-95"
        >
          <Icon name={paused ? 'play_arrow_fill' : 'pause'} class="h-[18px] w-[18px]" />
        </button>
        <button
          type="button"
          aria-label={muted ? 'Activar sonido' : 'Silenciar sonido'}
          title={item.kind === 'video' ? (muted ? 'Activar sonido' : 'Silenciar sonido') : 'Solo vídeos'}
          disabled={item.kind !== 'video'}
          onclick={toggleSound}
          class="glass-button inline-flex h-9 w-9 items-center justify-center rounded-full
            text-on-surface transition-all duration-state-change active:scale-95
            disabled:opacity-50"
        >
          <Icon
            name={muted || item.kind !== 'video' ? 'volume_off' : 'volume_up'}
            class="h-[18px] w-[18px]"
          />
        </button>
      </div>
    </div>
  </header>

  <div
    bind:this={stage}
    class="flex min-h-0 flex-1 flex-col items-center justify-center px-gutter-xl py-gutter-lg"
  >
    {#if isText}
      <div
        data-private
        class="flex aspect-[4/3] max-h-full w-full max-w-lg flex-col justify-center rounded-2xl
          border border-glass-specular p-gutter-xl text-center shadow-xl"
        style={`background-color: ${item.background ?? 'var(--color-primary)'};`}
      >
        <p class="text-headline-md font-title text-white">{caption}</p>
        <span class="sr-only">Publicado a las {statusTime(item.timestamp)}</span>
      </div>
    {:else if phase === 'error'}
      <div
        role="alert"
        class="glass-card flex max-h-full w-full max-w-sm flex-col items-center gap-gutter-sm
          rounded-2xl p-gutter-lg text-center"
      >
        <Icon name="image" class="h-10 w-10 text-error" />
        <p class="font-body text-body-md text-on-surface">No se pudo cargar este estado</p>
        <button
          type="button"
          onclick={onretry}
          class="glass-button inline-flex min-h-9 items-center rounded-full px-gutter-lg
            py-gutter-xs font-label text-label-sm text-primary transition-colors
            duration-state-change"
        >Reintentar</button>
      </div>
    {:else}
      <div
        class="glass-card flex max-h-full flex-col rounded-2xl p-gutter-md"
        style={mediaCardStyle}
      >
        <div
          class="relative flex w-full items-center justify-center overflow-hidden rounded-xl
            border border-glass-specular/80 {phase !== 'ready' ? 'min-h-56' : ''}"
        >
          {#if item.kind === 'video' && native && mediaUrl}
            <video
              bind:this={videoEl}
              data-private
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
              class="max-h-[52vh] w-full rounded-xl bg-scrim object-contain
                {phase === 'ready' ? 'opacity-100' : 'opacity-0'}"
            ></video>
          {:else if imageSource}
            <img
              src={imageSource}
              data-private
              alt={caption || 'Estado'}
              onload={handleImageLoad}
              onerror={() => onerror()}
              class="max-h-[52vh] w-full rounded-xl object-contain
                {phase === 'ready' ? 'opacity-100' : 'opacity-0'}"
            />
          {:else if demoPreview}
            <img
              src={demoPreview}
              data-private
              alt={caption || 'Estado'}
              onload={handleDemoImageLoad}
              class="max-h-[52vh] w-full rounded-xl object-contain"
            />
            {#if item.kind === 'video'}
              <span class="absolute inset-0 flex items-center justify-center" aria-hidden="true">
                <span
                  class="inline-flex h-14 w-14 items-center justify-center rounded-full border
                    border-glass-specular glass-tint [--glass-tint-o:90%] text-primary shadow-md"
                >
                  <Icon name="play_arrow_fill" class="h-8 w-8" />
                </span>
              </span>
            {/if}
          {/if}
          {#if phase !== 'ready'}
            {#if mediaThumb}
              <img
                src={mediaThumb}
                data-private
                alt=""
                aria-hidden="true"
                class="pointer-events-none absolute inset-0 m-auto max-h-[52vh] max-w-full
                  scale-105 rounded-xl object-contain opacity-60 blur-2xl"
              />
            {:else}
              <div
                class="pointer-events-none absolute inset-0 m-auto h-56 w-36 rounded-2xl
                  glass-tint [--glass-tint-o:60%] [--glass-tint-color:var(--color-surface-container-high)] opacity-60 blur-2xl motion-safe:animate-pulse"
                aria-hidden="true"
              ></div>
            {/if}
            <div
              role="status"
              aria-live="polite"
              class="absolute inset-0 flex flex-col items-center justify-center gap-gutter-sm
                rounded-xl glass-tint [--glass-tint-o:45%] backdrop-blur-sm"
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
        <div
          class="flex w-full items-center justify-between gap-gutter-md px-gutter-sm
            pb-gutter-xs pt-gutter-md"
        >
          <p data-private class="min-w-0 break-words font-body text-body-lg text-on-surface">{caption}</p>
          <span data-private class="shrink-0 font-body text-body-sm tabular-nums text-on-surface-variant">
            {statusTime(item.timestamp)}
          </span>
        </div>
      </div>
    {/if}
  </div>

  <footer
    class="glass-bar border-t border-glass-specular/60 px-gutter-xl py-gutter-md"
  >
    {#if replyStatus}
      <p role="status" aria-live="polite" class="pb-gutter-xs text-body-sm text-primary">
        {replyStatus}
      </p>
    {/if}
    <form
      onsubmit={(event) => {
        event.preventDefault();
        onreply();
      }}
      class="glass-field flex items-center gap-gutter-sm rounded-full px-gutter-md py-gutter-xs
        transition-colors duration-state-change"
    >
      <button
        type="button"
        aria-label="Reaccionar con corazón"
        title="Reaccionar con corazón"
        onclick={onreact}
        disabled={sending}
        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full
          text-tertiary transition-colors duration-state-change hover:bg-surface-container-low/80
          disabled:opacity-50"
      >
        <Icon name="favorite" class="h-[18px] w-[18px]" />
      </button>
      <input
        type="text"
        data-private="placeholder"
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
        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary
          text-on-primary shadow-sm transition-all duration-state-change hover:opacity-95
          active:scale-95 disabled:opacity-50"
      >
        <Icon name="arrow_upward" class="h-[18px] w-[18px]" />
      </button>
    </form>
  </footer>
</main>
