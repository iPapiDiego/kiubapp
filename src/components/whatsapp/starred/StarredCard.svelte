<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import {
    fileExtension,
    formatFileSize,
    formatMediaTime,
    messagePreviewText,
  } from '../../../scripts/media-format';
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
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    message: Message;
    chatName: string;
    target: string;
    now: number;
    removing?: boolean;
    onremove: () => void;
    onopenchat: () => void;
  }

  let {
    message,
    chatName,
    target,
    now,
    removing = false,
    onremove,
    onopenchat,
  }: Props = $props();

  let cardEl = $state<HTMLElement | null>(null);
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

  const isMedia = $derived(
    message.kind === 'image' || message.kind === 'video' || message.kind === 'sticker',
  );
  const isDocument = $derived(message.kind === 'document');
  const preview = $derived(isMedia ? previewFor(message, photo ?? thumb, !isTauriRuntime()) : null);
  function handlePreviewError(): void {
    if (!photo) return;
    photo = null;
    forgetPhotoThumb(message);
  }
  const text = $derived(messagePreviewText(message));
  const senderName = $derived(message.from_me ? 'Tú' : message.sender_name || 'Desconocido');
  const time = $derived(formatMediaTime(message.timestamp, now));
  const iso = $derived(new Date(message.timestamp * 1000).toISOString());
  const docMeta = $derived(
    isDocument
      ? [fileExtension(message), formatFileSize(message.media?.size ?? 0)]
          .filter(Boolean)
          .join(' · ')
      : '',
  );
  const cardClass = 'glass-card flex flex-col gap-gutter-sm rounded-2xl p-gutter-lg';
  const label = $derived(`${chatName}: ${text}`);
</script>

<article bind:this={cardEl} class={cardClass} aria-label={label}>
  <div class="flex items-center justify-between gap-gutter-md">
    <div class="flex min-w-0 items-center gap-gutter-sm" data-private>
      <span class="truncate font-title text-title-md text-primary">{senderName}</span>
      <span class="shrink-0 text-body-sm text-on-surface-variant">{target}</span>
    </div>
    <div class="flex shrink-0 items-center gap-gutter-xs">
      <button
        type="button"
        aria-label="Quitar estrella"
        title="Quitar estrella"
        disabled={removing}
        onclick={onremove}
        class="inline-flex h-8 w-8 items-center justify-center rounded-full text-primary
          transition-colors duration-state-change hover:bg-surface-container-high
          focus-visible:outline-primary disabled:opacity-50"
      >
        <Icon name="star_fill" class="h-4 w-4" />
      </button>
      <time
        data-private
        class="font-body text-body-sm tabular-nums text-on-surface-variant"
        datetime={iso}>{time}</time
      >
    </div>
  </div>

  <div class="flex items-center gap-gutter-md">
    {#if preview}
      <img
        src={preview}
        data-private
        alt=""
        loading="lazy"
        decoding="async"
        onerror={handlePreviewError}
        class="h-16 w-20 shrink-0 rounded-xl border border-glass-specular object-cover"
      />
      <p data-private class="min-w-0 flex-1 break-words text-body-md text-on-surface">{text}</p>
    {:else if isDocument}
      <span
        class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border
          border-glass-specular bg-secondary-container text-primary"
        aria-hidden="true"
      >
        <Icon name="description" class="h-5 w-5" />
      </span>
      <span class="flex min-w-0 flex-1 flex-col" data-private>
        <span class="break-words font-title text-title-md text-on-surface">{text}</span>
        {#if docMeta}
          <span class="font-body text-body-sm tabular-nums text-on-surface-variant">{docMeta}</span>
        {/if}
      </span>
    {:else}
      <p data-private class="min-w-0 flex-1 break-words text-body-md text-on-surface">{text}</p>
    {/if}
    {#if message.kind === 'image' && photoStatus}
      <span role="status" class="inline-flex items-center gap-1 font-body text-body-sm text-on-surface-variant">
        <Icon name={photoStatus === 'offline' ? 'info' : photoStatus === 'gone' ? 'delete' : photoStatus === 'loading' ? 'download' : 'error'} class="h-4 w-4" />
        {#if photoStatus === 'loading'}
          {mediaUi.retrying[`${message.chat_jid}:${message.id}`] ? 'Pidiendo al teléfono…' : 'Cargando…'}
        {:else if photoStatus === 'offline'}Sin conexión
        {:else if photoStatus === 'gone'}Ya no está disponible
        {:else}No se pudo descargar{/if}
      </span>
      {#if photoStatus !== 'loading' && photoStatus !== 'gone'}
        <button type="button" onclick={() => retryPhoto()} class="min-h-8 shrink-0 rounded-full border border-primary bg-surface-container-high px-gutter-sm font-label text-label-sm text-primary focus-visible:outline-primary">Reintentar</button>
      {/if}
    {/if}
    <button
      type="button"
      onclick={onopenchat}
      class="inline-flex shrink-0 items-center gap-gutter-xs rounded-full px-gutter-sm
        py-gutter-xs font-label text-label-md text-primary transition-colors
        duration-state-change hover:bg-surface-container-high focus-visible:outline-primary"
    >
      <Icon name="chevron_right" class="h-4 w-4" />
      Ir al chat
    </button>
  </div>
</article>

<style>
  article {
    content-visibility: auto;
    contain-intrinsic-size: auto 140px;
  }
</style>
