<script lang="ts">
  import type { Attachment } from '../../../types/wa';
  import { formatFileSize } from '../../../scripts/attachment-send';
  import { formatDuration } from '../../../scripts/conversation-logic';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    file: Attachment & { duration_s?: number };
    onopen: () => void;
    onremove: () => void;
  }
  let { file, onopen, onremove }: Props = $props();

  const visual = $derived(file.kind === 'image' || file.kind === 'video');
  let seconds = $state(0);
  let broken = $state(false);
  const duration = $derived(seconds || (file.duration_s ?? 0));

  function readDuration(event: Event): void {
    const value = (event.currentTarget as HTMLVideoElement).duration;
    if (Number.isFinite(value)) seconds = value;
  }
</script>

<div class="relative h-24 shrink-0 {visual ? 'w-24' : 'w-48'}">
  {#if visual}
    <button type="button" data-private aria-label={`Abrir ${file.name}`} title={file.name}
      disabled={!file.preview} onclick={onopen}
      class="glass-field relative block h-full w-full overflow-hidden rounded-[16px] text-on-surface-variant
        focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary">
      {#if file.preview && !broken}
        {#if file.preview.mime.startsWith('video/')}
          <video data-private src={`${file.preview.url}#t=0.1`} muted playsinline preload="metadata" tabindex="-1"
            onloadedmetadata={readDuration} onerror={() => (broken = true)}
            class="pointer-events-none h-full w-full object-cover"></video>
        {:else}
          <img src={file.preview.url} data-private alt="" draggable="false" onerror={() => (broken = true)}
            class="h-full w-full object-cover" />
        {/if}
      {:else}
        <span class="flex h-full w-full items-center justify-center">
          <Icon name={file.kind === 'video' ? 'movie' : 'image'} class="h-8 w-8" />
        </span>
      {/if}
      {#if file.kind === 'video'}
        <span aria-hidden="true" class="glass-tint [--glass-tint-o:88%] absolute left-1/2 top-1/2 inline-flex
          h-9 w-9 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full text-primary">
          <Icon name="play_arrow_fill" class="h-5 w-5" />
        </span>
        {#if duration > 0}
          <span class="glass-tint [--glass-tint-o:85%] absolute bottom-1 right-1 rounded-full px-1.5
            font-body text-body-sm tabular-nums text-on-surface">{formatDuration(duration)}</span>
        {/if}
      {/if}
    </button>
  {:else}
    <div data-private title={file.name}
      class="glass-field flex h-full w-full items-center gap-gutter-sm rounded-[16px] py-2 pl-2.5 pr-8">
      <span class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
        <Icon name={file.kind === 'audio' ? 'music_note' : 'description'} class="h-5 w-5" />
      </span>
      <span class="flex min-w-0 flex-col">
        <span class="line-clamp-2 break-all font-label text-label-md text-on-surface">{file.name}</span>
        {#if file.error}
          <span class="line-clamp-2 break-words font-body text-body-sm text-error">{file.error}</span>
        {:else}
          <span class="font-body text-body-sm text-on-surface-variant">{formatFileSize(file.size)}</span>
        {/if}
      </span>
    </div>
  {/if}
  <button type="button" data-remove aria-label={`Quitar ${file.name}`} title="Quitar" onclick={onremove}
    class="absolute right-1 top-1 inline-flex h-7 w-7 items-center justify-center rounded-full
      border border-white/60 bg-black/70 text-white shadow-sm after:absolute after:-inset-1.5
      hover:bg-black/85 focus-visible:outline-2 focus-visible:outline-primary">
    <Icon name="close" class="h-4 w-4" />
  </button>
  {#if file.error}
    <span role="alert" data-private title={file.error}
      class="absolute bottom-1 left-1 inline-flex rounded-full bg-error-container p-0.5 text-on-error-container">
      <Icon name="error" class="h-4 w-4" />
      <span class="sr-only">{file.error}</span>
    </span>
  {/if}
</div>
