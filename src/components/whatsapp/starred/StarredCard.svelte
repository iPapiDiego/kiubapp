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
  import Icon from '../../ui/Icon.svelte';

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
      ? 'glass-row-active flex flex-col gap-gutter-sm rounded-2xl p-gutter-lg'
      : 'glass-card flex flex-col gap-gutter-sm rounded-2xl p-gutter-lg',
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
        <Icon name="star_fill" class="h-4 w-4" />
      </button>
      <time
        class="font-body text-body-sm tabular-nums text-on-surface-variant"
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
      <p class="min-w-0 flex-1 break-words text-body-md text-on-surface">{text}</p>
    {:else if isDocument}
      <span
        class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border
          border-glass-specular bg-secondary-container text-primary"
        aria-hidden="true"
      >
        <Icon name="description" class="h-5 w-5" />
      </span>
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="break-words font-title text-title-md text-on-surface">{text}</span>
        {#if docMeta}
          <span class="font-body text-body-sm tabular-nums text-on-surface-variant">{docMeta}</span>
        {/if}
      </span>
    {:else}
      <p class="min-w-0 flex-1 break-words text-body-md text-on-surface">{text}</p>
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
