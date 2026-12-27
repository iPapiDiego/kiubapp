<script lang="ts">
  import type { MediaSource, Message } from '../../../types/wa';
  import {
    fileExtension,
    formatFileSize,
    messagePreviewText,
  } from '../../../scripts/media-format';
  import { previewFor } from '../../../scripts/media-preview';
  import { isTauriRuntime } from '../../../lib/platform';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    message: Message;
    thumb: string | null;
    source: MediaSource | null;
    caption: string;
    loading?: boolean;
  }

  let { message, thumb, source, caption, loading = false }: Props = $props();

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
  const downloadPercent = $derived(mediaUi.progress[message.id]?.percent ?? 0);
</script>

<div
  data-private
  class="flex min-h-40 items-center justify-center glass-tint [--glass-tint-o:40%] [--glass-tint-color:var(--color-surface-container-low)] p-gutter-lg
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
      <video
        src={source.url}
        poster={preview ?? undefined}
        controls
        playsinline
        class="max-h-[55vh] w-full rounded-xl bg-scrim object-contain"
      ></video>
    {:else if preview}
      <div class="relative w-full">
        <img src={preview} alt="" class="max-h-[55vh] w-full rounded-xl object-contain" />
        {#if loading}
          <div
            role="status"
            class="absolute inset-0 flex flex-col items-center justify-center gap-gutter-xs
              rounded-xl glass-tint [--glass-tint-o:60%] backdrop-blur-sm"
          >
            <span
              class="h-8 w-8 rounded-full border-2 border-primary/60 border-t-transparent
                motion-safe:animate-spin"
              aria-hidden="true"
            ></span>
            <span class="font-body text-body-sm text-on-surface tabular-nums">
              {downloadPercent > 0 ? `Cargando vídeo… ${downloadPercent}%` : 'Cargando vídeo…'}
            </span>
          </div>
        {:else}
          <span class="absolute inset-0 flex items-center justify-center" aria-hidden="true">
            <span
              class="inline-flex h-14 w-14 items-center justify-center rounded-full
                glass-tint [--glass-tint-o:90%] text-primary shadow-md"
            >
              <Icon name="play_arrow_fill" class="h-8 w-8" />
            </span>
          </span>
        {/if}
      </div>
    {:else if loading}
      <div
        role="status"
        class="flex w-full flex-col items-center justify-center gap-gutter-sm py-gutter-xl
          text-on-surface-variant"
      >
        <span
          class="h-8 w-8 rounded-full border-2 border-primary/60 border-t-transparent
            motion-safe:animate-spin"
          aria-hidden="true"
        ></span>
        <span class="font-body text-body-sm text-on-surface tabular-nums">
          {downloadPercent > 0 ? `Cargando vídeo… ${downloadPercent}%` : 'Cargando vídeo…'}
        </span>
      </div>
    {/if}
  {:else if isAudio}
    {#if source?.url}
      <audio controls src={source.url} class="w-full"></audio>
    {:else if loading}
      <div
        role="status"
        class="flex flex-col items-center gap-gutter-sm py-gutter-xl text-center text-primary"
      >
        <span
          class="h-8 w-8 rounded-full border-2 border-primary/60 border-t-transparent
            motion-safe:animate-spin"
          aria-hidden="true"
        ></span>
        <p class="font-body text-body-md text-on-surface tabular-nums">
          {downloadPercent > 0 ? `Cargando audio… ${downloadPercent}%` : 'Cargando audio…'}
        </p>
      </div>
    {:else}
      <div class="flex flex-col items-center gap-gutter-sm py-gutter-xl text-primary">
        <Icon name="mic" class="h-12 w-12" />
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
        <Icon name="description" class="h-8 w-8" />
      </span>
      <p class="break-all font-title text-title-md text-on-surface">{fileName}</p>
      <p class="font-body text-body-sm text-on-surface-variant tabular-nums">
        {fileExtension(message)} · {size}
      </p>
    </div>
  {:else if isLink}
    <div class="flex flex-col items-center gap-gutter-sm py-gutter-lg text-center">
      <span class="text-primary" aria-hidden="true">
        <Icon name="link" class="h-10 w-10" />
      </span>
      <p class="break-all text-body-md text-on-surface">
        {caption || messagePreviewText(message)}
      </p>
    </div>
  {/if}
</div>
