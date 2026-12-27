<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { onAccountChange } from '../../../scripts/account-reset';
  import {
    clearPhotoImage,
    formatFileSize,
    imageAutoDownload,
    loadPhotoImage,
    loadThumbnail,
    openMediaSource,
    predecodeImage,
    previewUrl,
  } from '../../../scripts/conversation-media';
  import { createPhotoPrivacyGuard, isPhotoGone, markPhotoGone, photoFailureStatus, photoRetryDelay, recordPhotoAttempt, type PhotoStatus } from '../../../scripts/conversation-media-retry';
  import { mediaBoxStyle } from '../../../scripts/conversation-media-box';
  import { mediaBoxForMessage, rememberMediaMeasure } from '../../../scripts/conversation-media-size';
  import { mediaMeasureVersion } from '../../../scripts/conversation-media-size.svelte';
  import { mediaUi, openViewer } from '../../../scripts/conversation-media-state.svelte';
  import { fadeInOnce } from '../../../scripts/message-motion';
  import { isSaving, onSaverChange } from '../../../scripts/background-saver';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    message: Message;
    variant?: 'single' | 'tile' | 'sticker';
  }
  let { message, variant = 'single' }: Props = $props();

  const native = isTauriRuntime();
  const privacy = createPhotoPrivacyGuard();
  let root = $state<HTMLDivElement | null>(null);
  let thumb = $state<string | null>(null);
  let full = $state<string | null>(null);
  let opening = $state(false);
  let status = $state<PhotoStatus | null>(null);

  const progress = $derived(mediaUi.progress[message.id] ?? null);
  const percent = $derived(progress?.percent ?? 0);
  const askingPhone = $derived(mediaUi.retrying[`${message.chat_jid}:${message.id}`] === true);
  const shown = $derived(full ?? thumb);
  const alt = $derived(
    message.caption?.trim() || message.media?.file_name || (message.kind === 'sticker' ? 'Sticker' : 'Foto'),
  );
  const box = $derived.by(() => {
    mediaMeasureVersion();
    return mediaBoxForMessage(message, 'image');
  });
  function handleImageLoad(event: Event): void {
    if (variant !== 'single') return;
    const img = event.currentTarget as HTMLImageElement | null;
    if (img) rememberMediaMeasure(message, img.naturalWidth, img.naturalHeight);
  }
  function handleImageError(): void {
    if (full) {
      clearPhotoImage(message);
      full = null;
      status = 'failed';
    } else {
      thumb = null;
      if (!imageAutoDownload(message)) status = 'failed';
    }
  }
  const frameClass = $derived(
    variant === 'tile'
      ? 'relative aspect-[16/10] w-full overflow-hidden rounded-lg border border-glass-specular/80 '
        + 'glass-tint [--glass-tint-o:55%]'
      : variant === 'sticker'
        ? 'relative h-28 w-28 max-w-full overflow-hidden rounded-xl bg-transparent'
        : 'relative max-w-full overflow-hidden rounded-lg border border-glass-specular/80 '
          + 'glass-tint [--glass-tint-o:55%]',
  );
  const frameStyle = $derived(variant === 'single' ? mediaBoxStyle(box) : undefined);
  const imageFit = $derived(
    variant === 'sticker' || (variant === 'single' && !box.crop)
      ? 'object-contain'
      : 'object-cover',
  );

  $effect(() => {
    const onLock = (event: Event): void => {
      if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked === false) {
        const token = privacy.token();
        void loadThumbnail(native, message).then((value) => {
          if (privacy.valid(token) && value) thumb = value;
        });
        return;
      }
      privacy.invalidate();
      thumb = null;
      full = null;
      status = null;
      opening = false;
    };
    const stopAccount = onAccountChange((change) => {
      if (change.type !== 'reset') return;
      privacy.invalidate();
      thumb = null;
      full = null;
      status = null;
      opening = false;
    });
    window.addEventListener('shell-lock-changed', onLock);
    return () => { privacy.invalidate(); stopAccount(); window.removeEventListener('shell-lock-changed', onLock); };
  });

  $effect(() => {
    const id = message.id;
    void id;
    let alive = true;
    const token = privacy.token();
    void loadThumbnail(native, message).then((value) => {
      if (alive && privacy.valid(token) && value) thumb = value;
    });
    return () => { alive = false; };
  });

  $effect(() => {
    const current = message;
    const target = root;
    full = null;
    status = null;
    if (isPhotoGone(current)) { status = 'gone'; return; }
    if (!native || !target || !imageAutoDownload(current)) return;
    let alive = true;
    let visible = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let loading = false;
    let generation = 0;
    let locked = document.documentElement.dataset.locked === 'true';
    const key = `${current.chat_jid}:${current.id}`;
    const online = (): boolean => navigator.onLine &&
      (!document.documentElement.dataset.waState || document.documentElement.dataset.waState === 'connected');
    const clearPhone = (): void => {
      if (!mediaUi.retrying[key]) return;
      const next = { ...mediaUi.retrying };
      delete next[key];
      mediaUi.retrying = next;
    };
    const load = (): void => {
      // Sin verse no se descarga nada; se reintenta al volver.
      if (isSaving()) return;
      if (!alive || !visible || locked || loading || full || isPhotoGone(current)) return;
      if (!online()) { status = 'offline'; return; }
      const delay = photoRetryDelay(current);
      if (delay === null) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (!alive || !visible || locked || full || !online() || isSaving()) return;
        const run = generation;
        const token = privacy.token();
        loading = true;
        status = 'loading';
        void loadPhotoImage(native, current, undefined, () => {
          if (!alive || !visible || locked || run !== generation || !privacy.valid(token) || !online() || photoRetryDelay(current) !== 0) return false;
          recordPhotoAttempt(current);
          return true;
        }).then((value) => {
          if (!alive || locked || run !== generation || !privacy.valid(token)) return;
          if (value) { full = value; status = null; }
          else if (visible) status = 'failed';
        }).catch((error: unknown) => {
          if (!alive || locked || run !== generation || !privacy.valid(token)) return;
          status = photoFailureStatus(error, online());
          if (status === 'gone') markPhotoGone(current);
        }).finally(() => {
          clearPhone();
          if (run !== generation) return;
          loading = false;
          // Sigue a la vista: el siguiente intento espera cada vez más.
          if (status === 'failed') load();
        });
      }, delay);
    };
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
      visible = entries.some((entry) => entry.isIntersecting);
      if (visible) load();
      else if (timer) clearTimeout(timer);
    });
    if (observer) observer.observe(target);
    else { visible = true; load(); }
    const resume = (): void => { if (visible) load(); };
    const lock = (event: Event): void => {
      locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
      if (locked) {
        generation += 1;
        loading = false;
        if (timer) clearTimeout(timer);
        full = null;
      } else resume();
    };
    window.addEventListener('online', resume);
    window.addEventListener('offline', resume);
    window.addEventListener('wa-state-change', resume);
    window.addEventListener('shell-lock-changed', lock);
    const stopSaver = onSaverChange((saving) => { if (!saving) resume(); });
    return () => {
      stopSaver();
      alive = false;
      if (timer) clearTimeout(timer);
      observer?.disconnect();
      window.removeEventListener('online', resume);
      window.removeEventListener('offline', resume);
      window.removeEventListener('wa-state-change', resume);
      window.removeEventListener('shell-lock-changed', lock);
    };
  });

  $effect(() => {
    if (typeof window === 'undefined') return;
    const onCleared = (): void => {
      privacy.invalidate();
      full = null;
      status = null;
      opening = false;
    };
    window.addEventListener('wa-media-cache-cleared', onCleared);
    return () => window.removeEventListener('wa-media-cache-cleared', onCleared);
  });

  async function open(): Promise<void> {
    if (opening) return;
    if (isPhotoGone(message)) { status = 'gone'; return; }
    status = null;
    opening = true;
    const token = privacy.token();
    try {
      // La burbuja pinta la vista previa; el visor pide siempre el original.
      const source = full && (!native || message.kind !== 'image')
        ? { url: full, mime: message.media?.mime ?? 'image/jpeg' }
        : await openMediaSource(native, message);
      if (native && message.kind === 'image') await predecodeImage(source.url);
      if (!privacy.valid(token)) return;
      if (native && message.kind === 'image' && source.url) full = previewUrl(source);
      openViewer(source, alt, { width: box.width, height: box.height });
    } catch (error: unknown) {
      if (privacy.valid(token)) {
        status = photoFailureStatus(error, navigator.onLine);
        if (status === 'gone') markPhotoGone(message);
      }
    } finally {
      opening = false;
      const key = `${message.chat_jid}:${message.id}`;
      if (mediaUi.retrying[key]) {
        const next = { ...mediaUi.retrying };
        delete next[key];
        mediaUi.retrying = next;
      }
    }
  }
</script>

<div bind:this={root} class={frameClass} style={frameStyle}>
  <button
    type="button"
    aria-label={variant === 'sticker' ? 'Abrir sticker' : 'Abrir foto'}
    title={variant === 'sticker' ? 'Abrir sticker' : 'Abrir foto'}
    onclick={open}
    class="block h-full w-full focus-visible:outline-2 focus-visible:outline-primary focus-visible:outline-offset-[-2px]"
  >
    {#if shown}
      <img
        src={shown}
        data-private
        alt={alt}
        draggable="false"
        use:fadeInOnce={message.id}
        onload={handleImageLoad}
        onerror={handleImageError}
        class="h-full w-full {imageFit}"
      />
    {:else}
      <span class="flex h-full w-full items-center justify-center bg-surface-container-high text-on-surface-variant font-body text-body-sm">
        {#if !status && !opening}
          {message.media && message.media.size > 5 * 1024 * 1024 ? `Descargar (${formatFileSize(message.media.size)})` : 'Foto'}
        {/if}
      </span>
    {/if}
  </button>
  {#if native && shown && !full && message.media && message.media.size > 5 * 1024 * 1024 && !opening && !status}
    <span class="pointer-events-none absolute bottom-2 left-2 rounded-full glass-tint px-gutter-sm py-1 text-label-sm text-on-surface">
      Descargar ({formatFileSize(message.media.size)})
    </span>
  {/if}
  {#if status && status !== 'loading'}
    <div
      class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-gutter-xs
        rounded-lg glass-tint [--glass-tint-o:90%] p-gutter-xs text-center"
    >
      <span role="status" class="flex items-center justify-center gap-1 font-body text-body-sm text-on-surface">
        <Icon name={status === 'offline' ? 'info' : status === 'gone' ? 'delete' : 'error'} class="h-4 w-4" />
        {status === 'offline' ? 'Sin conexión' : status === 'gone' ? 'Ya no está disponible' : 'No se pudo descargar'}
      </span>
      {#if status !== 'gone'}<button
        type="button"
        onclick={open}
        class="min-h-8 rounded-full border border-primary bg-surface-container-high
          px-gutter-sm font-label text-label-sm text-primary hover:bg-surface-container-highest
          focus-visible:outline-2 focus-visible:outline-primary"
      >Reintentar</button>{/if}
    </div>
  {:else if opening || status === 'loading'}
    <div
      class="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center
        gap-gutter-xs glass-tint [--glass-tint-o:70%] text-center"
      role="status"
    >
      <span class="flex items-center justify-center gap-1 font-body text-body-sm text-on-surface tabular-nums">
        <Icon name={askingPhone ? 'devices' : 'download'} class="h-4 w-4" />
        {askingPhone ? 'Pidiendo al teléfono…' : `Descargando… ${percent}%`}
      </span>
      <span class="block h-1 w-24 overflow-hidden rounded-full bg-surface-container-high">
        {#if askingPhone}
          <span class="phone-bar block h-full w-1/3 rounded-full bg-primary"></span>
        {:else}
          <span class="block h-full bg-primary" style={`width: ${percent}%`}></span>
        {/if}
      </span>
    </div>
  {/if}
</div>

<style>
  .phone-bar {
    animation: phone-bar 1.4s ease-in-out infinite;
  }
  @keyframes phone-bar {
    from { transform: translateX(-100%); }
    to { transform: translateX(300%); }
  }
  @media (prefers-reduced-motion: reduce) {
    .phone-bar {
      animation: none;
      transform: translateX(100%);
    }
  }
</style>
