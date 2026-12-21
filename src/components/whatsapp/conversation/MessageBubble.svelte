<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { formatClock, formatDuration } from '../../../scripts/conversation-logic';
  import QuotedPreview from './QuotedPreview.svelte';
  import ReactionBar from './ReactionBar.svelte';
  import RichText from './RichText.svelte';

  interface Props {
    message: Message;
    onreact: (emoji: string) => void;
    onreply: (message: Message) => void;
  }
  let { message, onreact, onreply }: Props = $props();

  const ICON = {
    smile:
      'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 '
      + '11.99 2zM12 20c-4.42 0-8-3.5-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm3.5-9c.83 '
      + '0 1.5-.67 1.5-1.5S16.33 8 15.5 8 14 8.67 14 9.5s.67 1.5 1.5 1.5zm-7 0c.83 0 '
      + '1.5-.67 1.5-1.5S9.33 8 8.5 8 7 8.67 7 9.5 7.67 11 8.5 11zm3.5 6.5c2.33 0 '
      + '4.31-1.46 5.11-3.5H6.89c.8 2.04 2.78 3.5 5.11 3.5z',
    reply:
      'M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z',
    clock:
      'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 '
      + '2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 '
      + '3.15.75-1.23-4.5-2.67z',
    single: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
    double:
      'M18 7l-1.41-1.41-6.34 6.34 1.41 1.41L18 7zm4.24-1.41L11.66 16.17 7.48 12l-1.41 '
      + '1.41L11.66 19l12-12-1.42-1.41zM.41 13.41L6 19l1.41-1.41L1.83 12 .41 13.41z',
    error: 'M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z',
    play: 'M8 5v14l11-7z',
    image:
      'M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 '
      + '2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z',
    video:
      'M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 '
      + '1-.45 1-1v-3.5l4 4v-11l-4 4z',
    document:
      'M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 '
      + '16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z',
    generic:
      'M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z',
  };
  const WAVE = [10, 14, 20, 12, 22, 16, 20, 10, 14, 12, 18, 8];
  const LABEL: Record<Message['kind'], string> = {
    text: 'Mensaje',
    image: 'Foto',
    video: 'Vídeo',
    audio: 'Audio',
    voice: 'Nota de voz',
    document: 'Documento',
    sticker: 'Sticker',
    location: 'Ubicación',
    contact: 'Contacto',
    poll: 'Encuesta',
    deleted: 'Mensaje eliminado',
    unsupported: 'Mensaje no compatible',
  };

  let menuOpen = $state(false);
  const fromMe = $derived(message.from_me);
  const isAudio = $derived(message.kind === 'audio' || message.kind === 'voice');
  const isCard = $derived(message.kind !== 'text' && message.kind !== 'deleted');
  const caption = $derived(message.caption?.trim() ?? '');
  const media = $derived(message.media);
  const statusKind = $derived.by(() => {
    if (message.status === 'pending') return 'clock';
    if (message.status === 'sent') return 'single';
    if (message.status === 'delivered' || message.status === 'read') return 'double';
    if (message.status === 'failed') return 'error';
    return '';
  });
  const STATUS_LABEL: Record<string, string> = {
    pending: 'Pendiente de envío',
    sent: 'Enviado',
    delivered: 'Entregado',
    read: 'Leído',
    failed: 'Error al enviar',
  };
  const statusClass = $derived(
    message.status === 'read'
      ? 'text-primary'
      : message.status === 'failed'
        ? 'text-error'
        : 'text-on-secondary-container/80',
  );
  const bubbleClass = $derived.by(() => {
    const base = 'flex min-w-0 flex-col gap-gutter-xs rounded-xl backdrop-blur-2xl '
      + 'border shadow-md ring-1 ring-glass-specular/40 ';
    return fromMe
      ? `${base} px-gutter-lg py-gutter-md rounded-br-sm bg-secondary-container/75 `
        + 'border-glass-specular/85'
      : `${base} p-gutter-md rounded-bl-sm bg-surface-container-lowest/65 `
        + 'border-glass-specular/90';
  });
  const cardIcon = $derived(
    message.kind === 'image'
      ? ICON.image
      : message.kind === 'video'
        ? ICON.video
        : message.kind === 'document'
          ? ICON.document
          : ICON.generic,
  );
  const fileName = $derived(
    media?.file_name || (message.kind === 'image' ? 'Foto' : LABEL[message.kind] ?? 'Contenido'),
  );
</script>

<div
  class="group flex w-full flex-col gap-gutter-xs
    {fromMe ? 'items-end' : 'items-start'}"
  oncontextmenu={(event) => { event.preventDefault(); menuOpen = true; }}
>
  <div class="relative flex max-w-[72%] items-end gap-gutter-sm">
    <div class={bubbleClass}>
      {#if message.quoted}
        <QuotedPreview
          senderName={message.quoted.sender_name}
          preview={message.quoted.preview}
        />
      {/if}
      {#if isAudio}
        <div class="flex items-center gap-gutter-md px-gutter-xs py-gutter-xs">
          <button
            type="button"
            disabled
            title="Próximamente"
            aria-label="Reproducir nota de voz"
            class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary
              text-on-primary shadow-sm"
          >
            <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={ICON.play} />
            </svg>
          </button>
          <div class="flex h-6 items-center gap-1" aria-hidden="true">
            {#each WAVE as height, index (index)}
              <span
                class="w-1 rounded-full {index < 5 ? 'bg-primary' : 'bg-outline-variant'}"
                style={`height: ${height}px`}
              ></span>
            {/each}
          </div>
          <span
            class="shrink-0 rounded-full border border-glass-specular bg-surface-container-lowest/80
              px-gutter-sm py-0.5 font-mono text-mono-sm text-on-surface tabular-nums"
          >1x</span>
          <span class="shrink-0 font-mono text-mono-sm text-on-surface tabular-nums">
            {formatDuration(media?.duration_s ?? 0)}
          </span>
        </div>
      {:else if isCard}
        <div
          class="flex min-w-44 items-center gap-gutter-sm rounded-lg border border-glass-specular/80
            bg-surface-container-lowest/55 px-gutter-md py-gutter-md"
        >
          <span
            class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full
              bg-primary/15 text-primary"
          >
            <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={cardIcon} />
            </svg>
          </span>
          <span class="flex min-w-0 flex-col">
            <span class="font-label text-label-md text-on-surface">{LABEL[message.kind]}</span>
            <span class="truncate font-body text-body-sm text-on-surface-variant">{fileName}</span>
          </span>
        </div>
      {:else if message.kind === 'deleted'}
        <p class="px-gutter-xs font-body text-body-md italic text-on-surface-variant">
          Este mensaje se eliminó
        </p>
      {:else if message.text}
        <div class="px-gutter-xs font-body text-body-md text-on-surface">
          <RichText text={message.text} />
        </div>
      {/if}
      {#if isCard && caption}
        <div class="px-gutter-xs font-body text-body-md text-on-surface">
          <RichText text={caption} />
        </div>
      {/if}
      <span
        class="inline-flex items-center gap-1 self-end px-gutter-xs font-body text-body-sm
          tabular-nums {fromMe ? 'text-on-secondary-container' : 'text-on-surface-variant'}"
      >
        {formatClock(message.timestamp)}
        {#if fromMe && statusKind}
          <svg
            class="h-4 w-4 shrink-0 {statusClass}"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-label={STATUS_LABEL[message.status ?? ''] ?? ''}
          >
            <path d={ICON[statusKind as keyof typeof ICON]} />
          </svg>
        {/if}
      </span>
    </div>
    <div
      class="absolute -top-3 flex items-center gap-1 opacity-0 transition-opacity
        group-hover:opacity-100 group-focus-within:opacity-100
        {fromMe ? '-left-20' : '-right-20'}"
    >
      <button
        type="button"
        aria-label="Responder"
        title="Responder"
        onclick={() => onreply(message)}
        class="inline-flex h-7 w-7 items-center justify-center rounded-full border
          border-glass-specular/80 bg-surface-container-lowest/85 text-on-surface-variant
          shadow-sm backdrop-blur-xl hover:text-on-surface"
      >
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.reply} />
        </svg>
      </button>
      <button
        type="button"
        aria-label="Reaccionar"
        title="Reaccionar"
        aria-expanded={menuOpen}
        onclick={() => (menuOpen = !menuOpen)}
        class="inline-flex h-7 w-7 items-center justify-center rounded-full border
          border-glass-specular/80 bg-surface-container-lowest/85 text-on-surface-variant
          shadow-sm backdrop-blur-xl hover:text-on-surface"
      >
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.smile} />
        </svg>
      </button>
    </div>
  </div>
  {#if message.reactions.length > 0 || menuOpen}
    <div class="-mt-2 z-10 {fromMe ? 'mr-gutter-md' : 'ml-gutter-md'}">
      <ReactionBar
        reactions={message.reactions}
        {fromMe}
        align={fromMe ? 'right' : 'left'}
        open={menuOpen}
        onclose={() => (menuOpen = false)}
        onpick={(emoji) => onreact(emoji)}
      />
    </div>
  {/if}
</div>
