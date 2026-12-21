<script lang="ts">
  import type { MediaSource, Message } from '../../../types/wa';
  import {
    fileExtension,
    formatFileSize,
    messagePreviewText,
  } from '../../../scripts/media-format';
  import { previewFor } from '../../../scripts/media-preview';
  import { isTauriRuntime } from '../../../lib/platform';

  interface Props {
    message: Message;
    thumb: string | null;
    source: MediaSource | null;
    caption: string;
  }

  let { message, thumb, source, caption }: Props = $props();

  const ICON = {
    doc: 'M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 '
      + '16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z',
    audio: 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 '
      + '4-1.79 4-4V7h4V3h-6z',
    play: 'M8 5v14l11-7z',
    link: 'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7'
      + 'c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1'
      + 's-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z',
  };

  const kind = $derived(message.kind);
  const isImage = $derived(kind === 'image' || kind === 'sticker');
  const isVideo = $derived(kind === 'video');
  const isAudio = $derived(kind === 'audio' || kind === 'voice');
  const isDocument = $derived(kind === 'document');
  const isLink = $derived(kind === 'text');
  const preview = $derived(previewFor(message, thumb, !isTauriRuntime()));
  const visual = $derived(isImage ? (source?.url ?? preview) : null);
  const fileName = $derived(message.media?.file_name || 'Archivo');
  const size = $derived(formatFileSize(message.media?.size ?? 0));
</script>

<div
  class="flex min-h-40 items-center justify-center bg-surface-container-low p-gutter-lg
    text-on-surface"
>
  {#if isImage && visual}
    <img
      src={visual}
      alt={messagePreviewText(message)}
      class="max-h-[55vh] w-full rounded-xl object-contain"
    />
  {:else if isVideo}
    {#if source?.url}
      <video src={source.url} controls class="max-h-[55vh] w-full rounded-xl"></video>
    {:else if preview}
      <div class="relative w-full">
        <img src={preview} alt="" class="max-h-[55vh] w-full rounded-xl object-cover" />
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
      </div>
    {/if}
  {:else if isAudio}
    {#if source?.url}
      <audio controls src={source.url} class="w-full"></audio>
    {:else}
      <div class="flex flex-col items-center gap-gutter-sm py-gutter-xl text-primary">
        <svg class="h-12 w-12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.audio} />
        </svg>
        <p class="text-body-md text-on-surface">{messagePreviewText(message)}</p>
      </div>
    {/if}
  {:else if isDocument}
    <div class="flex flex-col items-center gap-gutter-sm py-gutter-lg text-center">
      <span
        class="inline-flex h-16 w-16 items-center justify-center rounded-2xl border
          border-glass-specular bg-secondary-container text-primary"
        aria-hidden="true"
      >
        <svg class="h-8 w-8" viewBox="0 0 24 24" fill="currentColor">
          <path d={ICON.doc} />
        </svg>
      </span>
      <p class="break-all font-title text-title-md text-on-surface">{fileName}</p>
      <p class="font-mono text-mono-sm text-on-surface-variant tabular-nums">
        {fileExtension(message)} · {size}
      </p>
    </div>
  {:else if isLink}
    <div class="flex flex-col items-center gap-gutter-sm py-gutter-lg text-center">
      <span class="text-primary" aria-hidden="true">
        <svg class="h-10 w-10" viewBox="0 0 24 24" fill="currentColor">
          <path d={ICON.link} />
        </svg>
      </span>
      <p class="break-all text-body-md text-on-surface">
        {caption || messagePreviewText(message)}
      </p>
    </div>
  {/if}
</div>
