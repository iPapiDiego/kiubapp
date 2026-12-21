<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { formatClock } from '../../../scripts/conversation-logic';
  import { saveMediaAs } from '../../../scripts/conversation-media';
  import {
    readReadReceipts,
    subscribeReadReceipts,
    visibleReceiptStatus,
  } from '../../../scripts/receipts-preference';
  import Icon from '../../ui/Icon.svelte';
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

  type StatusIcon = '' | 'schedule' | 'done' | 'done_all' | 'error';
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
  let readReceipts = $state(readReadReceipts());

  onMount(() => subscribeReadReceipts((enabled) => {
    readReceipts = enabled;
  }));

  const fromMe = $derived(message.from_me);
  const isMedia = $derived(message.kind !== 'text' && message.kind !== 'deleted');
  const isVoice = $derived(message.kind === 'voice' || message.kind === 'audio');
  const photoGroup = $derived(Boolean(group && group.length > 1));
  const visibleStatus = $derived(visibleReceiptStatus(message.status, readReceipts));
  const statusKind = $derived.by((): StatusIcon => {
    if (visibleStatus === 'pending') return 'schedule';
    if (visibleStatus === 'sent') return 'done';
    if (visibleStatus === 'delivered' || visibleStatus === 'read') return 'done_all';
    if (visibleStatus === 'failed') return 'error';
    return '';
  });
  const statusClass = $derived(
    visibleStatus === 'failed'
      ? 'text-error'
      : visibleStatus === 'read'
        ? 'text-read'
        : 'text-tick',
  );
  const bubbleClass = $derived.by(() => {
    if (message.kind === 'sticker') return 'flex min-w-0 flex-col gap-gutter-xs p-0';
    const base = 'flex min-w-0 flex-col gap-gutter-xs rounded-xl text-on-surface ';
    const width = photoGroup ? 'w-[444px] max-w-full ' : '';
    return fromMe
      ? `${base}${width}glass-bubble-out px-gutter-lg py-gutter-md rounded-br-sm`
      : `${base}${width}glass-bubble-in p-gutter-md rounded-bl-sm`;
  });
  const caption = $derived.by(() => {
    if (group && group.length > 1) {
      for (let i = group.length - 1; i >= 0; i -= 1) {
        const value = group[i]?.caption?.trim();
        if (value) return value;
      }
    }
    return message.caption?.trim() ?? '';
  });
  const metaClass = $derived(
    `inline-flex shrink-0 items-center gap-1 px-gutter-xs font-body text-body-sm tabular-nums ` +
      (fromMe ? 'text-on-secondary-container' : 'text-on-surface-variant'),
  );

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

{#snippet meta()}
  <span class={metaClass}>
    {formatClock(message.timestamp)}
    {#if fromMe && statusKind}
      <Icon name={statusKind} class="h-4 w-4 shrink-0 {statusClass}"
        label={STATUS_LABEL[visibleStatus ?? ''] ?? ''} />
    {/if}
  </span>
{/snippet}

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
        <div class="flex w-full items-start justify-between gap-gutter-md px-gutter-xs">
          <div class="min-w-0 flex-1 font-body text-body-md text-on-surface">
            <RichText text={caption} />
          </div>
          {#if !isVoice}{@render meta()}{/if}
        </div>
      {:else if !isVoice}
        <span class="self-end">{@render meta()}</span>
      {/if}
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
          class="glass-button inline-flex h-7 w-7 items-center justify-center rounded-full
            text-on-surface-variant shadow-sm hover:text-on-surface"
        >
          <Icon name="reply" class="h-4 w-4" />
        </button>
        <button
          type="button"
          aria-label="Reaccionar"
          title="Reaccionar"
          aria-expanded={reactionOpen}
          onclick={() => { reactionOpen = !reactionOpen; contextOpen = false; }}
          class="glass-button inline-flex h-7 w-7 items-center justify-center rounded-full
            text-on-surface-variant shadow-sm hover:text-on-surface"
        >
          <Icon name="sentiment_satisfied" class="h-4 w-4" />
        </button>
      {/if}
      <button
        type="button"
        aria-label="Más opciones"
        title="Más opciones"
        aria-expanded={contextOpen}
        onclick={openMore}
        class="glass-button inline-flex h-7 w-7 items-center justify-center rounded-full
          text-on-surface-variant shadow-sm hover:text-on-surface"
      >
        <Icon name="more_horiz" class="h-4 w-4" />
      </button>
    </div>
  </div>
  {#if message.reactions.length > 0 || reactionOpen}
    <div class="-mt-3 z-10 {fromMe ? 'mr-gutter-md' : 'ml-gutter-md'}">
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
