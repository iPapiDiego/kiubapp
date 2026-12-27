<script lang="ts">
  import { onMount } from 'svelte';
  import { fadeInOnce } from '../../../scripts/message-motion';
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import {
    STICKER_MAX_RETRIES,
    clearStickerImage,
    loadStickerImage,
    stickerAutoDownload,
  } from '../../../scripts/conversation-media';
  import { mediaUi, openViewer } from '../../../scripts/conversation-media-state.svelte';
  import StickerSound from './StickerSound.svelte';

  interface Props {
    message: Message;
  }
  let { message }: Props = $props();

  const native = isTauriRuntime();
  const alt = $derived(message.caption?.trim() || 'Sticker');
  const canAuto = $derived(stickerAutoDownload(message));
  const progress = $derived(mediaUi.progress[message.id] ?? null);
  const percent = $derived(progress?.percent ?? 0);

  let root = $state<HTMLDivElement | null>(null);
  let status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
  let image = $state<string | null>(null);
  let cleared = $state(false);
  let disposed = false;
  let retries = 0;

  async function download(): Promise<void> {
    if (status === 'loading' || status === 'ready') return;
    cleared = false;
    status = 'loading';
    const value = await loadStickerImage(native, message);
    if (disposed) return;
    if (value) {
      image = value;
      status = 'ready';
    } else {
      status = 'error';
    }
  }

  function retry(): void {
    retries = 0;
    image = null;
    clearStickerImage(message);
    status = 'idle';
    void download();
  }

  function imageFailed(): void {
    if (disposed) return;
    image = null;
    if (retries < STICKER_MAX_RETRIES) {
      retries += 1;
      clearStickerImage(message);
      status = 'idle';
      void download();
      return;
    }
    status = 'error';
  }

  function open(): void {
    if (!image) return;
    openViewer(
      { url: image, mime: message.media?.mime ?? 'image/webp' },
      alt,
      { width: 176, height: 176 },
    );
  }

  $effect(() => {
    if (typeof window === 'undefined') return;
    const onCleared = (): void => {
      image = null;
      clearStickerImage(message);
      if (!native) {
        status = 'idle';
        void download();
        return;
      }
      status = 'idle';
      cleared = true;
    };
    window.addEventListener('wa-media-cache-cleared', onCleared);
    return () => window.removeEventListener('wa-media-cache-cleared', onCleared);
  });

  onMount(() => {
    if (!native) {
      void download();
      return () => { disposed = true; };
    }
    if (!canAuto || !root) return () => { disposed = true; };
    if (typeof IntersectionObserver === 'undefined') {
      void download();
      return () => { disposed = true; };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void download();
      },
      { rootMargin: '160px' },
    );
    observer.observe(root);
    return () => {
      disposed = true;
      observer.disconnect();
    };
  });
</script>

<div
  bind:this={root}
  class="relative h-44 w-44 max-w-full shrink-0"
  aria-busy={status === 'loading'}
>
  {#if status === 'ready' && image}
    <button
      type="button"
      aria-label="Abrir sticker"
      title="Abrir sticker"
      onclick={open}
      class="block h-full w-full rounded-2xl bg-transparent"
    >
      <img
        src={image}
        data-private
        alt={alt}
        draggable="false"
        use:fadeInOnce={message.id}
        onerror={imageFailed}
        class="h-full w-full object-contain"
      />
    </button>
    {#if message.media?.has_sound}
      <StickerSound {message} />
    {/if}
  {:else if status === 'error'}
    <div
      role="alert"
      class="flex h-full w-full flex-col items-center justify-center gap-gutter-xs
        rounded-2xl border border-glass-specular/70 glass-tint [--glass-tint-o:45%] p-gutter-sm
        text-center"
    >
      <svg class="h-10 w-10 text-on-surface-variant" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path
          d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5
            13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z"
        />
      </svg>
      <span class="font-body text-body-sm text-error">No se pudo descargar</span>
      <button
        type="button"
        onclick={retry}
        class="rounded-full border border-glass-specular/80 glass-tint
          px-gutter-sm py-0.5 font-label text-label-sm text-primary hover:bg-surface-container-high"
      >Reintentar</button>
    </div>
  {:else if status === 'loading'}
    <div
      role="status"
      aria-label="Descargando sticker"
      class="flex h-full w-full flex-col items-center justify-center gap-gutter-xs
        rounded-2xl glass-tint [--glass-tint-o:35%]"
    >
      {#if percent > 0}
        <span class="font-body text-body-sm text-on-surface-variant tabular-nums">
          {percent}%
        </span>
        <span class="block h-1 w-20 overflow-hidden rounded-full bg-surface-container-high">
          <span class="block h-full bg-primary" style={`width: ${percent}%`}></span>
        </span>
      {:else}
        <span
          class="h-8 w-8 rounded-full border-2 border-primary/60 border-t-transparent
            motion-safe:animate-spin"
          aria-hidden="true"
        ></span>
      {/if}
    </div>
  {:else if !canAuto || cleared}
    <div
      class="flex h-full w-full flex-col items-center justify-center gap-gutter-xs
        rounded-2xl border border-glass-specular/70 glass-tint [--glass-tint-o:35%] text-center"
    >
      <svg class="h-10 w-10 text-on-surface-variant" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path
          d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5
            13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z"
        />
      </svg>
      <button
        type="button"
        onclick={download}
        class="rounded-full border border-glass-specular/80 glass-tint
          px-gutter-sm py-0.5 font-label text-label-sm text-primary hover:bg-surface-container-high"
      >Descargar</button>
    </div>
  {:else}
    <div
      class="h-full w-full rounded-2xl glass-tint [--glass-tint-o:20%] motion-safe:animate-pulse"
      aria-hidden="true"
    ></div>
  {/if}
</div>
