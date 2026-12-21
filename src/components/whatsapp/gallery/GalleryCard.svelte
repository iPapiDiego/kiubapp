<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { formatMediaTime } from '../../../scripts/media-format';
  import { loadMessageThumb } from '../../../scripts/media-data';
  import { previewFor } from '../../../scripts/media-preview';
  import { isTauriRuntime } from '../../../lib/platform';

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

  const ICON = {
    audio: 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 '
      + '4-1.79 4-4V7h4V3h-6z',
    check: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
    play: 'M8 5v14l11-7z',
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

  const preview = $derived(previewFor(message, thumb, !isTauriRuntime()));
  const isHD = $derived(message.kind === 'image' && (message.media?.size ?? 0) >= 1_000_000);
  const isVideo = $derived(message.kind === 'video');
  const isAudio = $derived(message.kind === 'audio' || message.kind === 'voice');
  const time = $derived(formatMediaTime(message.timestamp, now));
  const duration = $derived.by(() => {
    const seconds = Math.round(message.media?.duration_s ?? 0);
    if (seconds <= 0) return '';
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  });
  const label = $derived(
    selectionMode
      ? `${selected ? 'Quitar de la selección' : 'Seleccionar'} ${chatName}, ${time}`
      : `Abrir ${chatName}, ${time}`,
  );
</script>

<button
  type="button"
  aria-label={label}
  aria-haspopup={selectionMode ? undefined : 'dialog'}
  aria-pressed={selectionMode ? selected : undefined}
  onclick={() => onactivate(message)}
  class="group flex h-full w-full flex-col overflow-hidden rounded-2xl border
    bg-surface-container-lowest/60 text-left shadow-md transition-all
    duration-state-change focus-visible:outline-primary
    {selected ? 'border-primary ring-2 ring-primary' : 'border-glass-specular'}"
>
  <span
    class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden
      bg-surface-container-high"
  >
    {#if preview}
      <img
        src={preview}
        alt=""
        loading="lazy"
        decoding="async"
        class="h-full w-full object-cover transition-transform duration-300
          group-hover:scale-[1.02]"
      />
    {:else if isAudio}
      <span class="flex flex-col items-center gap-gutter-xs text-primary" aria-hidden="true">
        <svg class="h-9 w-9" viewBox="0 0 24 24" fill="currentColor">
          <path d={ICON.audio} />
        </svg>
        {#if duration}
          <span class="font-mono text-mono-sm text-on-surface-variant">{duration}</span>
        {/if}
      </span>
    {:else}
      <span class="h-full w-full bg-secondary-container" aria-hidden="true"></span>
    {/if}

    {#if isHD}
      <span
        class="absolute left-2 top-2 rounded-full border border-glass-specular
          bg-surface-container-lowest/90 px-2 py-0.5 font-label text-label-sm
          text-on-surface shadow-sm"
        >HD</span
      >
    {/if}

    {#if isVideo}
      <span
        class="absolute bottom-2 right-2 inline-flex items-center gap-gutter-xs rounded-full
          bg-surface-container-lowest/85 px-gutter-sm py-0.5 font-mono text-mono-sm
          text-on-surface shadow-sm"
        aria-hidden="true"
      >
        <svg class="h-4 w-4 text-primary" viewBox="0 0 24 24" fill="currentColor">
          <path d={ICON.play} />
        </svg>
        {#if duration}<span>{duration}</span>{/if}
      </span>
    {/if}

    {#if selectionMode}
      <span
        class="absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center
          rounded-full border-2 border-glass-specular shadow-sm
          {selected
            ? 'bg-primary text-on-primary'
            : 'bg-surface-container-lowest/85 text-transparent'}"
        aria-hidden="true"
      >
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor">
          <path d={ICON.check} />
        </svg>
      </span>
    {/if}
  </span>
  <span
    class="flex shrink-0 flex-col gap-0.5 bg-surface-container-lowest/75 px-gutter-md py-gutter-sm
      backdrop-blur-md"
  >
    <span class="truncate font-title text-title-md text-on-surface">{chatName}</span>
    <span class="font-mono text-mono-sm tabular-nums text-on-surface-variant">{time}</span>
  </span>
</button>
