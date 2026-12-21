<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import {
    fileExtension,
    formatFileSize,
    formatMediaTime,
    messagePreviewText,
  } from '../../../scripts/media-format';
  import { loadMessageThumb } from '../../../scripts/media-data';
  import { previewFor } from '../../../scripts/media-preview';
  import { isTauriRuntime } from '../../../lib/platform';

  interface Props {
    message: Message;
    chatName: string;
    target: string;
    now: number;
    featured?: boolean;
    removing?: boolean;
    onremove: () => void;
    onopenchat: () => void;
  }

  let {
    message,
    chatName,
    target,
    now,
    featured = false,
    removing = false,
    onremove,
    onopenchat,
  }: Props = $props();

  const ICON = {
    star: 'M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73'
      + 'L5.82 21z',
    arrow: 'M12 4l-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z',
    doc: 'M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 '
      + '16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z',
  };

  let thumb = $state<string | null>(null);

  onMount(() => {
    if (!message.media?.has_thumb) return;
    let active = true;
    void loadMessageThumb(message.chat_jid, message.id).then((png) => {
      if (active && png) thumb = png;
    });
    return () => {
      active = false;
    };
  });

  const isMedia = $derived(
    message.kind === 'image' || message.kind === 'video' || message.kind === 'sticker',
  );
  const isDocument = $derived(message.kind === 'document');
  const preview = $derived(isMedia ? previewFor(message, thumb, !isTauriRuntime()) : null);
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
  const cardClass = $derived(
    featured
      ? 'flex flex-col gap-gutter-sm rounded-2xl border border-glass-specular '
        + 'bg-surface-container-lowest/70 p-gutter-lg shadow-md backdrop-blur-xl'
      : 'flex flex-col gap-gutter-sm rounded-2xl border border-glass-specular/90 '
        + 'bg-surface-container-lowest/65 p-gutter-lg shadow-sm backdrop-blur-xl',
  );
  const label = $derived(`${chatName}: ${text}`);
</script>

<article class={cardClass} aria-label={label}>
  <div class="flex items-center justify-between gap-gutter-md">
    <div class="flex min-w-0 items-center gap-gutter-sm">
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
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.star} />
        </svg>
      </button>
      <time
        class="font-mono text-mono-sm tabular-nums text-on-surface-variant"
        datetime={iso}>{time}</time
      >
    </div>
  </div>

  <div class="flex items-center gap-gutter-md">
    {#if preview}
      <img
        src={preview}
        alt=""
        loading="lazy"
        decoding="async"
        class="h-16 w-20 shrink-0 rounded-xl border border-glass-specular object-cover"
      />
    {:else if isDocument}
      <span
        class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border
          border-glass-specular bg-secondary-container text-primary"
        aria-hidden="true"
      >
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
          <path d={ICON.doc} />
        </svg>
      </span>
    {/if}
    <p class="min-w-0 flex-1 break-words text-body-md text-on-surface">{text}</p>
  </div>

  <div class="flex items-center justify-between gap-gutter-md">
    <span class="font-mono text-mono-sm tabular-nums text-on-surface-variant">{docMeta}</span>
    <button
      type="button"
      onclick={onopenchat}
      class="inline-flex min-h-8 items-center gap-gutter-xs rounded-full border border-outline
        px-gutter-md py-gutter-xs font-label text-label-md text-on-surface
        transition-colors duration-state-change hover:bg-surface-container-high
        focus-visible:outline-primary"
    >
      <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.arrow} />
      </svg>
      Ir al chat
    </button>
  </div>
</article>
