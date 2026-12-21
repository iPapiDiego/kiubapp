<script lang="ts">
  import type { WaStatusGroup, WaStatusItem } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { initialsFor } from '../../../scripts/chats-logic';
  import { formatStatusDate, statusPreviewDataUrl, statusTime, shortName } from './status-helpers';

  interface Props {
    group: WaStatusGroup;
    item: WaStatusItem;
    index: number;
    total: number;
    paused: boolean;
    progress: number;
    mediaUrl: string | null;
    mediaThumb: string | null;
    replyText: string;
    replyStatus: string;
    sending: boolean;
    now: number;
    onpause: () => void;
    onreact: () => void;
    onreply: () => void;
  }

  let {
    group,
    item,
    index,
    total,
    paused,
    progress,
    mediaUrl,
    mediaThumb,
    replyText = $bindable(),
    replyStatus,
    sending,
    now,
    onpause,
    onreact,
    onreply,
  }: Props = $props();

  const ICON = {
    pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
    play: 'M8 5v14l11-7z',
    volume: 'M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05c1.48-.73 2.5-2.25 '
      + '2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 '
      + '7-8.77s-2.99-7.86-7-8.77z',
    heart: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 '
      + '4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 '
      + '11.54L12 21.35z',
    send: 'M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z',
  };
  const preview = $derived(
    item.kind === 'image' || item.kind === 'video'
      ? (mediaUrl ?? mediaThumb ?? (isTauriRuntime() ? null : statusPreviewDataUrl(item)))
      : null,
  );
  const isText = $derived(item.kind === 'text');
  const caption = $derived(item.text ?? '');
  const meta = $derived(`${formatStatusDate(item.timestamp, now)} · ${index + 1} de ${total}`);
</script>

<main class="flex h-full min-h-0 min-w-0 flex-col bg-surface-container-lowest/20 backdrop-blur-md">
  <div class="flex items-center gap-1 px-gutter-xl pt-gutter-lg" aria-hidden="true">
    {#each Array(total) as _, i (i)}
      <span class="h-1 flex-1 overflow-hidden rounded-full bg-on-surface-variant/25">
        <span
          class="block h-full rounded-full bg-primary transition-[width] duration-100 ease-linear"
          style={`width: ${i < index ? 100 : i === index ? Math.min(100, progress * 100) : 0}%`}
        ></span>
      </span>
    {/each}
  </div>

  <header class="flex items-center justify-between gap-gutter-md px-gutter-xl py-gutter-lg">
    <div class="flex min-w-0 items-center gap-gutter-md">
      <span
        class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border-2
          border-glass-specular bg-primary-container font-title text-title-md
          text-on-primary-container shadow-sm"
        aria-hidden="true">{initialsFor(group.name)}</span
      >
      <div class="min-w-0">
        <h2 class="truncate font-title text-title-lg text-on-surface">{group.name}</h2>
        <p class="truncate text-body-sm text-on-surface-variant">{meta}</p>
      </div>
    </div>
    <div class="flex shrink-0 items-center gap-gutter-xs">
      <button
        type="button"
        aria-label={paused ? 'Reanudar estado' : 'Pausar estado'}
        title={paused ? 'Reanudar' : 'Pausar'}
        onclick={onpause}
        class="inline-flex h-9 w-9 items-center justify-center rounded-full border
          border-glass-specular/90 bg-surface-container-lowest/65 text-on-surface shadow-sm
          backdrop-blur-xl hover:bg-surface-container-lowest/90"
      >
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={paused ? ICON.play : ICON.pause} />
        </svg>
      </button>
      <button
        type="button"
        aria-label="Silenciar sonido (próximamente)"
        title="Próximamente"
        disabled
        class="inline-flex h-9 w-9 items-center justify-center rounded-full border
          border-glass-specular/90 bg-surface-container-lowest/65 text-on-surface shadow-sm
          backdrop-blur-xl disabled:opacity-50"
      >
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.volume} />
        </svg>
      </button>
    </div>
  </header>

  <div class="scrollbar-overlay flex min-h-0 flex-1 items-center justify-center overflow-y-auto p-gutter-xl">
    {#if isText}
      <div
        class="flex aspect-[4/3] max-h-[55vh] w-full max-w-lg flex-col justify-center rounded-2xl
          border border-glass-specular p-gutter-xl text-center shadow-lg"
        style={`background-color: ${item.background ?? 'var(--color-primary)'};`}
      >
        <p class="text-headline-md font-title text-white">{caption}</p>
        <span class="sr-only">Publicado a las {statusTime(item.timestamp)}</span>
      </div>
    {:else if preview}
      <div
        class="relative aspect-[4/3] max-h-[55vh] w-full max-w-lg overflow-hidden rounded-2xl
          border border-glass-specular bg-surface-container-low shadow-lg"
      >
        {#if item.kind === 'video' && mediaUrl}
          <video src={mediaUrl} controls class="h-full w-full object-contain"></video>
        {:else}
          <img src={preview} alt={caption || 'Estado'} class="h-full w-full object-cover" />
          {#if item.kind === 'video'}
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
          {/if}
        {/if}
        <div
          class="absolute inset-x-0 bottom-0 flex items-center justify-between gap-gutter-md
            bg-surface-container-lowest/80 px-gutter-md py-gutter-sm backdrop-blur-md"
        >
          <p class="truncate text-body-sm text-on-surface">{caption}</p>
          <span class="shrink-0 font-mono text-mono-sm tabular-nums text-on-surface-variant">
            {statusTime(item.timestamp)}
          </span>
        </div>
      </div>
    {:else}
      <div
        class="flex aspect-[4/3] max-h-[55vh] w-full max-w-lg items-center justify-center
          rounded-2xl border border-glass-specular bg-surface-container-low p-gutter-xl
          text-center text-body-sm text-on-surface-variant"
      >
        Vista previa no disponible
      </div>
    {/if}
  </div>

  {#if replyStatus}
    <p role="status" aria-live="polite" class="px-gutter-xl pb-gutter-xs text-body-sm text-primary">
      {replyStatus}
    </p>
  {/if}
  <form
    onsubmit={(event) => {
      event.preventDefault();
      onreply();
    }}
    class="mx-gutter-xl mb-gutter-xl flex items-center gap-gutter-sm rounded-full border
      border-glass-specular/90 bg-surface-container-lowest/55 px-gutter-md py-gutter-xs shadow-sm
      backdrop-blur-xl transition-colors duration-state-change focus-within:border-primary/45"
  >
    <button
      type="button"
      aria-label="Reaccionar con corazón"
      title="Reaccionar con corazón"
      onclick={onreact}
      disabled={sending}
      class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-error
        hover:bg-error-container/50 disabled:opacity-50"
    >
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.heart} />
      </svg>
    </button>
    <input
      type="text"
      aria-label={`Responder al estado de ${group.name}`}
      placeholder={`Responder a ${shortName(group.name)}…`}
      bind:value={replyText}
      class="min-w-0 flex-1 border-none bg-transparent p-0 font-body text-body-md
        text-on-surface placeholder:text-on-surface-variant focus-visible:outline-none"
    />
    <button
      type="submit"
      aria-label="Enviar respuesta"
      disabled={sending || replyText.trim().length === 0}
      class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary
        text-on-primary shadow-sm transition-opacity hover:opacity-95 disabled:opacity-50"
    >
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.send} />
      </svg>
    </button>
  </form>
</main>
