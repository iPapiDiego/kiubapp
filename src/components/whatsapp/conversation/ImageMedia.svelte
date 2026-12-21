<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import {
    imageAutoDownload,
    loadPhotoImage,
    loadThumbnail,
    openMediaSource,
  } from '../../../scripts/conversation-media';
  import { mediaUi, openViewer } from '../../../scripts/conversation-media-state.svelte';

  interface Props {
    message: Message;
    variant?: 'single' | 'tile' | 'sticker';
  }
  let { message, variant = 'single' }: Props = $props();

  const native = isTauriRuntime();
  let root = $state<HTMLDivElement | null>(null);
  let thumb = $state<string | null>(null);
  let full = $state<string | null>(null);
  let opening = $state(false);
  let error = $state(false);

  const progress = $derived(mediaUi.progress[message.id] ?? null);
  const percent = $derived(progress?.percent ?? 0);
  const shown = $derived(full ?? thumb);
  const alt = $derived(
    message.caption?.trim() || message.media?.file_name || (message.kind === 'sticker' ? 'Sticker' : 'Foto'),
  );
  const frameClass = $derived(
    variant === 'tile'
      ? 'relative aspect-[16/10] w-full overflow-hidden rounded-lg border border-glass-specular/80 '
        + 'glass-tint [--glass-tint-o:55%]'
      : variant === 'sticker'
        ? 'relative h-28 w-28 max-w-full overflow-hidden rounded-xl bg-transparent'
        : 'relative aspect-[4/3] w-72 max-w-full overflow-hidden rounded-lg '
          + 'border border-glass-specular/80 glass-tint [--glass-tint-o:55%]',
  );

  $effect(() => {
    const id = message.id;
    void id;
    let alive = true;
    void loadThumbnail(native, message).then((value) => {
      if (alive && value) thumb = value;
    });
    return () => { alive = false; };
  });

  $effect(() => {
    const id = message.id;
    void id;
    const current = message;
    const target = root;
    full = null;
    if (!native || !target || !imageAutoDownload(current)) return;
    let alive = true;
    const load = (): void => {
      void loadPhotoImage(native, current).then((value) => {
        if (alive && value) full = value;
      });
    };
    if (typeof IntersectionObserver === 'undefined') {
      load();
      return () => { alive = false; };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        load();
      },
      { rootMargin: '160px' },
    );
    observer.observe(target);
    return () => {
      alive = false;
      observer.disconnect();
    };
  });

  async function open(): Promise<void> {
    if (opening) return;
    error = false;
    opening = true;
    try {
      const source = full
        ? { url: full, mime: message.media?.mime ?? 'image/jpeg' }
        : await openMediaSource(native, message);
      if (native && message.kind === 'image' && source.url) full = source.url;
      openViewer(source, alt);
    } catch {
      error = true;
    } finally {
      opening = false;
    }
  }
</script>

<div bind:this={root} class={frameClass}>
  <button
    type="button"
    aria-label={variant === 'sticker' ? 'Abrir sticker' : 'Abrir foto'}
    title={variant === 'sticker' ? 'Abrir sticker' : 'Abrir foto'}
    onclick={open}
    class="block h-full w-full"
  >
    {#if shown}
      <img
        src={shown}
        alt={alt}
        draggable="false"
        class="h-full w-full {variant === 'sticker' ? 'object-contain' : 'object-cover'}"
      />
    {:else}
      <span
        class="flex h-full w-full items-center justify-center glass-tint [--glass-tint-color:var(--color-surface-container-low)]
          text-on-surface-variant"
        aria-hidden="true"
      >
        <svg class="h-8 w-8" viewBox="0 0 24 24" fill="currentColor">
          <path
            d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5
              13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z"
          />
        </svg>
      </span>
    {/if}
  </button>
  {#if error}
    <div
      class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-gutter-xs
        rounded-lg glass-tint [--glass-tint-o:90%] p-gutter-xs text-center"
    >
      <span class="font-body text-body-sm text-error">No se pudo descargar</span>
      <button
        type="button"
        onclick={open}
        class="rounded-full border border-glass-specular/80 glass-tint
          px-gutter-sm py-0.5 font-label text-label-sm text-primary hover:bg-surface-container-high"
      >Reintentar</button>
    </div>
  {:else if opening}
    <div
      class="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center
        gap-gutter-xs glass-tint [--glass-tint-o:70%]"
      role="status"
    >
      <span class="font-body text-body-sm text-on-surface tabular-nums">
        Descargando… {percent}%
      </span>
      <span class="block h-1 w-24 overflow-hidden rounded-full bg-surface-container-high">
        <span class="block h-full bg-primary" style={`width: ${percent}%`}></span>
      </span>
    </div>
  {/if}
</div>
