<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { formatClock } from '../../../scripts/conversation-logic';
  import { saveMediaAs } from '../../../scripts/conversation-media';
  import MessageMedia from './MessageMedia.svelte';
  import MessageMenu from './MessageMenu.svelte';
  import QuotedPreview from './QuotedPreview.svelte';
  import ReactionBar from './ReactionBar.svelte';
  import RichText from './RichText.svelte';

  interface Props {
    message: Message;
    group?: Message[];
    onreact: (emoji: string) => void;
    onreply: (message: Message) => void;
    onstar: (message: Message) => void;
    readOnly?: boolean;
  }
  let { message, group, onreact, onreply, onstar, readOnly = false }: Props = $props();

  const ICON = {
    smile:
      'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 '
      + '11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm3.5-9c.83 '
      + '0 1.5-.67 1.5-1.5S16.33 8 15.5 8 14 8.67 14 9.5s.67 1.5 1.5 1.5zm-7 0c.83 0 '
      + '1.5-.67 1.5-1.5S9.33 8 8.5 8 7 8.67 7 9.5 7.67 11 8.5 11zm3.5 6.5c2.33 0 '
      + '4.31-1.46 5.11-3.5H6.89c.8 2.04 2.78 3.5 5.11 3.5z',
    reply:
      'M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z',
    more: 'M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 '
      + '2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
    clock:
      'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 '
      + '2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 '
      + '3.15.75-1.23-4.5-2.67z',
    single: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
    double:
      'M18 7l-1.41-1.41-6.34 6.34 1.41 1.41L18 7zm4.24-1.41L11.66 16.17 7.48 12l-1.41 '
      + '1.41L11.66 19l12-12-1.42-1.41zM.41 13.41L6 19l1.41-1.41L1.83 12 .41 13.41z',
    error: 'M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z',
  };
  const STATUS_LABEL: Record<string, string> = {
    pending: 'Pendiente de envío',
    sent: 'Enviado',
    delivered: 'Entregado',
    read: 'Leído',
    failed: 'Error al enviar',
  };

  let reactionOpen = $state(false);
  let contextOpen = $state(false);
  let contextPos = $state({ x: 0, y: 0 });

  const fromMe = $derived(message.from_me);
  const statusKind = $derived.by(() => {
    if (message.status === 'pending') return 'clock';
    if (message.status === 'sent') return 'single';
    if (message.status === 'delivered' || message.status === 'read') return 'double';
    if (message.status === 'failed') return 'error';
    return '';
  });
  const statusClass = $derived(
    message.status === 'read'
      ? 'text-primary'
      : message.status === 'failed'
        ? 'text-error'
        : 'text-on-secondary-container/80',
  );
  const bubbleClass = $derived.by(() => {
    if (message.kind === 'sticker') return 'flex min-w-0 flex-col gap-gutter-xs p-0';
    const base = 'flex min-w-0 flex-col gap-gutter-xs rounded-xl backdrop-blur-2xl '
      + 'border shadow-md ring-1 ring-glass-specular/40 ';
    return fromMe
      ? `${base} px-gutter-lg py-gutter-md rounded-br-sm bg-secondary-container/75 `
        + 'border-glass-specular/85'
      : `${base} p-gutter-md rounded-bl-sm bg-surface-container-lowest/65 `
        + 'border-glass-specular/90';
  });
  const isMedia = $derived(message.kind !== 'text' && message.kind !== 'deleted');
  const caption = $derived.by(() => {
    if (group && group.length > 1) {
      for (let i = group.length - 1; i >= 0; i -= 1) {
        const value = group[i]?.caption?.trim();
        if (value) return value;
      }
    }
    return message.caption?.trim() ?? '';
  });

  function openMore(event: MouseEvent): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    openContext(fromMe ? rect.left - 190 : rect.right + 6, rect.bottom + 6);
  }

  function openContext(x: number, y: number): void {
    const width = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const height = typeof window !== 'undefined' ? window.innerHeight : 800;
    contextPos = {
      x: Math.min(Math.max(8, x), Math.max(8, width - 232)),
      y: Math.min(Math.max(8, y), Math.max(8, height - 310)),
    };
    reactionOpen = false;
    contextOpen = true;
  }
</script>

<div
  class="group relative flex w-full flex-col gap-gutter-xs
    {fromMe ? 'items-end' : 'items-start'}"
  oncontextmenu={(event) => { event.preventDefault(); openContext(event.clientX, event.clientY); }}
>
  <div class="relative flex max-w-[72%] items-end gap-gutter-sm">
    <div class={bubbleClass}>
      {#if message.quoted}
        <QuotedPreview
          senderName={message.quoted.sender_name}
          preview={message.quoted.preview}
        />
      {/if}
      {#if isMedia}
        <MessageMedia {message} {group} />
      {:else if message.kind === 'deleted'}
        <p class="px-gutter-xs font-body text-body-md italic text-on-surface-variant">
          Este mensaje se eliminó
        </p>
      {:else if message.text}
        <div class="px-gutter-xs font-body text-body-md text-on-surface">
          <RichText text={message.text} />
        </div>
      {/if}
      {#if isMedia && caption}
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
        {fromMe ? '-left-28' : '-right-28'}"
    >
      {#if !readOnly}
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
          aria-expanded={reactionOpen}
          onclick={() => { reactionOpen = !reactionOpen; contextOpen = false; }}
          class="inline-flex h-7 w-7 items-center justify-center rounded-full border
            border-glass-specular/80 bg-surface-container-lowest/85 text-on-surface-variant
            shadow-sm backdrop-blur-xl hover:text-on-surface"
        >
          <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.smile} />
          </svg>
        </button>
      {/if}
      <button
        type="button"
        aria-label="Más opciones"
        title="Más opciones"
        aria-expanded={contextOpen}
        onclick={openMore}
        class="inline-flex h-7 w-7 items-center justify-center rounded-full border
          border-glass-specular/80 bg-surface-container-lowest/85 text-on-surface-variant
          shadow-sm backdrop-blur-xl hover:text-on-surface"
      >
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.more} />
        </svg>
      </button>
    </div>
  </div>
  {#if message.reactions.length > 0 || reactionOpen}
    <div class="-mt-2 z-10 {fromMe ? 'mr-gutter-md' : 'ml-gutter-md'}">
      <ReactionBar
        reactions={message.reactions}
        {fromMe}
        align={fromMe ? 'right' : 'left'}
        open={reactionOpen && !readOnly}
        onclose={() => (reactionOpen = false)}
        onpick={(emoji) => onreact(emoji)}
      />
    </div>
  {/if}
  <MessageMenu
    open={contextOpen}
    x={contextPos.x}
    y={contextPos.y}
    {message}
    onclose={() => (contextOpen = false)}
    onreply={onreply}
    onreact={onreact}
    onstar={onstar}
    {readOnly}
    onsave={(item) => saveMediaAs(isTauriRuntime(), item)}
  />
</div>
