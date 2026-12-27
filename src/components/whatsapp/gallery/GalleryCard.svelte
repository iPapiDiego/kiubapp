<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { formatFileSize, formatMediaTime, isLinkMessage } from '../../../scripts/media-format';
  import {
    cancelPhotoThumb,
    forgetPhotoThumb,
    loadMessageThumb,
    peekPhotoThumb,
    photoThumbFailure,
    retryPhotoThumb,
    requestPhotoThumb,
    schedulePhotoRetry,
  } from '../../../scripts/media-data';
  import { isPhotoGone, photoFailureStatus, type PhotoStatus } from '../../../scripts/conversation-media-retry';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import { isPhotoAutoDownload } from '../../../scripts/media-thumb-queue';
  import { previewFor } from '../../../scripts/media-preview';
  import { isTauriRuntime } from '../../../lib/platform';
  import { onAccountChange } from '../../../scripts/account-reset';
  import type { IconName } from '../../../lib/icons';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    message: Message;
    chatName: string;
    now: number;
    selectionMode?: boolean;
    selected?: boolean;
    onactivate: (message: Message) => void;
  }

  let {
    message,
    chatName,
    now,
    selectionMode = false,
    selected = false,
    onactivate,
  }: Props = $props();

  let cardEl = $state<HTMLButtonElement | null>(null);
  let thumb = $state<string | null>(null);
  let photo = $state<string | null>(null);
  let photoStatus = $state<PhotoStatus | null>(null);
  let retryPhoto = (): void => {};

  onMount(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let epoch = 0;
    let inView = false;
    let observer: IntersectionObserver | null = null;
    photo = peekPhotoThumb(message);

    let stopRetry = (): void => {};
    let retries = 0;

    function loadPhoto(): void {
      stopRetry();
      if (!isPhotoAutoDownload(message) || photo) return;
      if (isPhotoGone(message)) { photoStatus = 'gone'; return; }
      photoStatus = 'loading';
      const token = epoch;
      void requestPhotoThumb(message).then((url) => {
        if (!active || !inView || token !== epoch) return;
        if (url) { photo = url; photoStatus = null; }
        else {
          photoStatus = photoThumbFailure(message);
          if (photoStatus === 'failed' && retries++ < 2) stopRetry = schedulePhotoRetry(message, loadPhoto);
        }
      });
    }

    retryPhoto = () => {
      if (!active || photoStatus === 'loading') return;
      photoStatus = 'loading';
      const token = epoch;
      void retryPhotoThumb(message).then((source) => {
        if (active && inView && token === epoch) { photo = source.url; photoStatus = null; }
      }).catch((error: unknown) => {
        if (active && inView && token === epoch) photoStatus = photoFailureStatus(error, navigator.onLine && document.documentElement.dataset.waState !== 'disconnected');
      });
    };

    if (message.media?.has_thumb) {
      void loadMessageThumb(message.chat_jid, message.id).then((png) => {
        if (active && png) thumb = png;
      });
    }

    if (isPhotoAutoDownload(message) && cardEl) {
      observer = new IntersectionObserver(
        (entries) => {
          const visible = entries.some((entry) => entry.isIntersecting);
          if (visible === inView) return;
          inView = visible;
          if (visible) loadPhoto();
          else { stopRetry(); cancelPhotoThumb(message); }
        },
        { rootMargin: '0px' },
      );
      observer.observe(cardEl);
    }

    const onOnline = (): void => {
      if (inView) loadPhoto();
    };
    const onState = (): void => {
      if (inView && document.documentElement.dataset.waState === 'connected') loadPhoto();
    };
    const onCleared = (): void => {
      photo = null;
      cancelPhotoThumb(message);
    };
    const onLock = (event: Event): void => {
      const locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
      if (locked) {
        epoch += 1;
        photo = null;
        thumb = null;
        photoStatus = null;
        stopRetry();
        cancelPhotoThumb(message);
        return;
      }
      if (inView) loadPhoto();
    };
    const stopAccount = onAccountChange((change) => {
      if (change.type !== 'reset') return;
      epoch += 1;
      photo = null;
      thumb = null;
      photoStatus = null;
      cancelPhotoThumb(message);
    });
    window.addEventListener('online', onOnline);
    window.addEventListener('wa-state-change', onState);
    window.addEventListener('shell-lock-changed', onLock);
    window.addEventListener('wa-media-cache-cleared', onCleared);

    return () => {
      active = false;
      stopRetry();
      stopAccount();
      observer?.disconnect();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('wa-state-change', onState);
      window.removeEventListener('shell-lock-changed', onLock);
      window.removeEventListener('wa-media-cache-cleared', onCleared);
      cancelPhotoThumb(message);
    };
  });

  const preview = $derived(previewFor(message, photo ?? thumb, !isTauriRuntime()));
  function handlePreviewError(): void {
    if (!photo) return;
    photo = null;
    forgetPhotoThumb(message);
  }
  const isVideo = $derived(message.kind === 'video');
  const isAudio = $derived(message.kind === 'audio' || message.kind === 'voice');
  const isLink = $derived(isLinkMessage(message));
  const time = $derived(formatMediaTime(message.timestamp, now));
  const duration = $derived.by(() => {
    const seconds = Math.round(message.media?.duration_s ?? 0);
    if (seconds <= 0) return '';
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  });
  const fallback = $derived.by((): { icon: IconName; label: string } => {
    if (isLink) return { icon: 'link', label: 'Enlace' };
    if (message.kind === 'document') return { icon: 'description', label: 'Documento' };
    if (isVideo) return { icon: 'movie', label: 'Vídeo' };
    if (message.kind === 'sticker') return { icon: 'image', label: 'Sticker' };
    if (message.kind === 'image') return { icon: 'image', label: 'Foto' };
    return { icon: 'description', label: 'Archivo' };
  });
  const audioLabel = $derived(
    duration || (message.kind === 'voice' ? 'Nota de voz' : 'Audio'),
  );
  const label = $derived(
    selectionMode
      ? `${selected ? 'Quitar de la selección' : 'Seleccionar'} ${chatName}, ${time}`
      : photoStatus && photoStatus !== 'loading' && photoStatus !== 'gone'
        ? `Reintentar foto de ${chatName}`
        : `Abrir ${chatName}, ${time}`,
  );
</script>

<button
  bind:this={cardEl}
  data-private
  type="button"
  aria-label={label}
  aria-haspopup={selectionMode ? undefined : 'dialog'}
  aria-pressed={selectionMode ? selected : undefined}
  onclick={() => { if (!selectionMode && photoStatus && photoStatus !== 'gone' && photoStatus !== 'loading') retryPhoto(); else onactivate(message); }}
  class="group flex h-full w-full flex-col overflow-hidden rounded-2xl text-left
    transition-all duration-state-change focus-visible:outline-primary
    {selected ? 'glass-row-active outline-2 outline-primary' : 'glass-card'}"
>
  <span
    class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden
      glass-tint [--glass-tint-o:50%] [--glass-tint-color:var(--color-surface-container-high)]"
  >
    {#if preview}
      <img
        src={preview}
        alt=""
        loading="lazy"
        decoding="async"
        onerror={handlePreviewError}
        class="h-full w-full object-cover motion-safe:transition-transform motion-safe:duration-300
          motion-safe:group-hover:scale-[1.02]"
      />
    {:else if message.kind === 'image'}
      <span class="font-body text-body-sm text-on-surface-variant">{photoStatus && !selectionMode ? '' : message.media && !isPhotoAutoDownload(message) ? `Descargar (${formatFileSize(message.media.size)})` : 'Foto'}</span>
    {:else if isAudio}
      <span class="flex flex-col items-center gap-gutter-xs text-primary" aria-hidden="true">
        <Icon name="mic" class="h-9 w-9" />
        <span class="font-body text-body-sm tabular-nums text-on-surface-variant">{audioLabel}</span>
      </span>
    {:else}
      <span
        class="flex flex-col items-center gap-gutter-xs px-gutter-md text-center text-primary"
        aria-hidden="true"
      >
        <Icon name={fallback.icon} class="h-9 w-9" />
        <span class="font-body text-body-sm text-on-surface-variant">{fallback.label}</span>
      </span>
    {/if}

    {#if photoStatus && !selectionMode}
      <span class="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-surface-container-high/95 p-2 text-center text-body-sm text-on-surface" role="status">
        <Icon name={photoStatus === 'offline' ? 'info' : photoStatus === 'gone' ? 'delete' : photoStatus === 'loading' ? 'download' : 'error'} class="h-4 w-4" />
        {#if photoStatus === 'loading'}
          {mediaUi.retrying[`${message.chat_jid}:${message.id}`] ? 'Pidiendo al teléfono…' : 'Cargando…'}
        {:else if photoStatus === 'gone'}Ya no está disponible
        {:else}
          {photoStatus === 'offline' ? 'Sin conexión' : 'No se pudo descargar'}
          <span class="inline-flex min-h-8 items-center rounded-full border border-primary bg-surface-container-high px-gutter-sm font-label text-label-sm text-primary">Reintentar</span>
        {/if}
      </span>
    {/if}

    {#if isVideo}
      <span
        class="absolute bottom-2 right-2 inline-flex items-center gap-gutter-xs rounded-full
          glass-tint [--glass-tint-o:85%] px-gutter-sm py-0.5 font-body text-body-sm
          text-on-surface tabular-nums shadow-sm"
        aria-hidden="true"
      >
        <Icon name="play_arrow_fill" class="h-4 w-4 text-primary" />
        {#if duration}<span>{duration}</span>{/if}
      </span>
    {/if}

    {#if selectionMode}
      <span
        class="absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center
          rounded-full border-2 border-glass-specular shadow-sm
          {selected
            ? 'bg-primary text-on-primary'
            : 'glass-tint [--glass-tint-o:85%] text-transparent'}"
        aria-hidden="true"
      >
        <Icon name="check" class="h-4 w-4" />
      </span>
    {/if}
  </span>
  <span
    class="flex shrink-0 flex-col gap-0.5 glass-tint [--glass-tint-o:40%] px-gutter-md py-gutter-sm"
  >
    <span class="truncate font-title text-title-md text-on-surface">{chatName}</span>
    <span class="font-body text-body-sm tabular-nums text-on-surface-variant">{time}</span>
  </span>
</button>
