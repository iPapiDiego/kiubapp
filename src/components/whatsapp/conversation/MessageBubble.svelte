<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { formatClock, textDirection } from '../../../scripts/conversation-logic';
  import { saveMediaAs } from '../../../scripts/conversation-media';
  import { messageActionBar } from '../../../scripts/message-menu';
  import { visibleReceiptStatus } from '../../../scripts/receipts-preference';
  import Icon from '../../ui/Icon.svelte';
  import { authorColorIndex, authorName, type AuthorPlace } from '../../../scripts/group-authors';
  import AttachmentStatus from './AttachmentStatus.svelte';
  import AuthorAvatar from './AuthorAvatar.svelte';
  import EmojiPicker from './EmojiPicker.svelte';
  import ForwardedLabel from './ForwardedLabel.svelte';
  import SendFailure from './SendFailure.svelte';
  import LinkCard from './LinkCard.svelte';
  import MessageMedia from './MessageMedia.svelte';
  import MessageMenu from './MessageMenu.svelte';
  import QuotedPreview from './QuotedPreview.svelte';
  import ReactionBar from './ReactionBar.svelte';
  import RichBubble from './RichBubble.svelte';
  import WaitingMessage from './WaitingMessage.svelte';
  import RichText from './RichText.svelte';
  import { isRichBubbleMessage } from '../../../scripts/rich-message';
  import {
    bubbleClassFor, captionFor, createMessageBubbleRuntime, isMediaMessage, statusKindFor,
    type StatusIcon,
  } from '../../../scripts/message-bubble-runtime.svelte';

  interface Props {
    message: Message;
    group?: Message[];
    /** Solo en grupos y en mensajes ajenos. */
    author?: AuthorPlace;
    onreact: (emoji: string) => void;
    onreply: (message: Message) => void;
    onstar: (message: Message) => void;
    onretry: (message: Message) => void;
    retrying?: boolean;
    readOnly?: boolean;
  }
  let { message, group, author, onreact, onreply, onstar, onretry, retrying = false, readOnly = false }: Props = $props();

  const STATUS_LABEL: Record<string, string> = {
    pending: 'Pendiente de envío',
    sent: 'Enviado',
    delivered: 'Entregado',
    read: 'Leído',
    failed: 'Error al enviar',
  };
  const ACTION_BUTTON = 'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full '
    + 'text-on-surface-variant transition-colors duration-state-change '
    + 'hover:bg-surface-container-high hover:text-on-surface '
    + 'focus-visible:bg-surface-container-high focus-visible:text-on-surface '
    + 'focus-visible:outline-primary';

  let rootEl = $state<HTMLDivElement | null>(null);
  let innerEl = $state<HTMLDivElement | null>(null);
  let bubbleEl = $state<HTMLDivElement | null>(null);
  let capsuleEl = $state<HTMLDivElement | null>(null);
  let reactButtonEl = $state<HTMLButtonElement | null>(null);

  const fromMe = $derived(message.from_me);
  const senderName = $derived(author === 'first' ? authorName(message) : '');
  const isText = $derived(message.kind === 'text');
  const isWaiting = $derived(message.kind === 'waiting');
  const direction = $derived(isText ? textDirection(message.text) : 'ltr');
  const isMedia = $derived(isMediaMessage(message, isWaiting));
  const isVoice = $derived(message.kind === 'voice' || message.kind === 'audio');
  const photoGroup = $derived(Boolean(group && group.length > 1));
  const metaClass = $derived(
    `msg-meta inline-flex shrink-0 items-center gap-1 px-gutter-xs font-body text-body-sm tabular-nums ` +
      (fromMe ? 'text-on-secondary-container' : 'text-on-surface-variant'),
  );
  const bar = $derived(messageActionBar(message, { readOnly }));
  const canReply = $derived(bar.reply);
  const canReact = $derived(bar.react);
  const hasMenu = $derived(bar.menu);
  const showBar = $derived(canReply || hasMenu);
  const bubble = createMessageBubbleRuntime({
    message: () => message, group: () => group, rootEl: () => rootEl, innerEl: () => innerEl,
    bubbleEl: () => bubbleEl, capsuleEl: () => capsuleEl, reactButtonEl: () => reactButtonEl,
    canReact: () => canReact, hasMenu: () => hasMenu,
    onreact: (emoji) => onreact(emoji), onreply: (item) => onreply(item),
  });
  const visibleStatus = $derived(visibleReceiptStatus(message.status, bubble.readReceipts));
  const statusKind = $derived<StatusIcon>(statusKindFor(visibleStatus));
  const statusClass = $derived(
    visibleStatus === 'failed'
      ? 'text-error'
      : visibleStatus === 'read'
        ? 'text-read'
        : 'text-tick',
  );
  const bubbleClass = $derived(bubbleClassFor(message, { isText, isWaiting, photoGroup, fromMe }));
  const linkWrapClass = $derived(
    isText && message.link ? (fromMe ? 'msg-wrap-link-out' : 'msg-wrap-link-in') : '',
  );
  const caption = $derived(captionFor(message, group));
</script>

{#snippet meta(extraClass = '')}
  <span data-private class="{metaClass} {extraClass}">
    {#if message.edited && message.kind !== 'deleted' && message.kind !== 'system'}<span>Editado</span>{/if}
    {formatClock(message.timestamp)}
    {#if fromMe && statusKind}
      <Icon name={statusKind} class="h-4 w-4 shrink-0 {statusClass}"
        label={STATUS_LABEL[visibleStatus ?? ''] ?? ''} />
    {/if}
  </span>
{/snippet}

<div
  bind:this={rootEl}
  class="group relative flex w-full flex-col gap-gutter-xs
    {fromMe ? 'items-end' : 'items-start'} {author ? 'pl-9' : ''}"
  onmouseenter={bubble.onMouseEnter}
  onmouseleave={bubble.onMouseLeave}
  onfocusin={bubble.onFocusIn}
  onfocusout={bubble.onFocusOut}
  oncontextmenu={bubble.openContext}
>
  {#if senderName}
    <AuthorAvatar jid={message.sender_jid} name={senderName} onopen={bubble.openAuthor} />
  {/if}
  <div bind:this={innerEl} class="relative flex max-w-[72%] items-end gap-gutter-sm {linkWrapClass}">
    <div bind:this={bubbleEl} data-message-part class={bubbleClass} dir={isText ? direction : undefined} data-private>
      {#if senderName}
        <button type="button" onclick={bubble.openAuthor}
          dir="auto"
          title={senderName}
          aria-label={`Ver ficha de ${senderName}`}
          class="msg-author truncate px-gutter-xs text-start font-label hover:underline focus-visible:outline-2
            focus-visible:outline-primary {message.kind === 'sticker' ? 'msg-author-chip max-w-full self-start rounded-md' : 'w-full'}"
          style="color: var(--color-author-{authorColorIndex(message.sender_jid)})"
        >{senderName}</button>
      {/if}
      <ForwardedLabel score={message.forwarded} {fromMe} />
      {#if message.quoted}
        <div class="w-full shrink-0">
          <QuotedPreview
            senderName={message.quoted.sender_name}
            preview={message.quoted.preview}
            quoted={message.quoted}
            chatJid={message.chat_jid}
            quotedId={message.quoted.chat_jid ? null : message.quoted.id}
          />
        </div>
      {/if}
      {#if isText && message.link}
        <div class="w-full min-w-0 shrink-0"><LinkCard {message} link={message.link} /></div>
      {/if}
      {#if isWaiting}
        <WaitingMessage />
      {:else if isRichBubbleMessage(message)}
        <RichBubble {message} {readOnly} {retrying} />
      {:else if isMedia}
        <MessageMedia {message} {group} />
      {:else if message.kind === 'deleted'}
        <p class="px-gutter-xs font-body text-body-md italic text-on-surface-variant">
          Este mensaje se eliminó
        </p>
      {:else if message.text}
        <div dir="auto" class="msg-text min-w-0 px-gutter-xs font-body text-on-surface">
          <RichText text={message.text} />
        </div>
      {/if}
      {#if isMedia && caption}
        <div class="flex w-full min-w-0 flex-wrap items-end justify-start gap-x-gutter-sm gap-y-gutter-xs px-gutter-xs">
          <div dir="auto" class="msg-text min-w-0 font-body text-on-surface">
            <RichText text={caption} />
          </div>
          {#if !isVoice}{@render meta('ms-auto')}{/if}
        </div>
      {:else if !isVoice}
        <span class="self-end shrink-0{isText ? ' ms-auto' : ''}">{@render meta()}</span>
      {/if}
    </div>
    {#if showBar}
      <div
        bind:this={capsuleEl}
        data-message-part
        class="absolute z-10 inline-flex items-center gap-0.5 rounded-full glass-button p-0.5
          transition-opacity duration-state-change motion-reduce:transition-none {bubble.barVisibility}"
        style={bubble.capsuleStyle}
      >
        {#if canReply}
          <button
            type="button"
            aria-label="Responder"
            title="Responder"
            onclick={() => onreply(message)}
            class={ACTION_BUTTON}
          >
            <Icon name="reply" class="h-4 w-4" />
          </button>
          <button
            bind:this={reactButtonEl}
            type="button"
            aria-label="Reaccionar"
            title="Reaccionar"
            aria-expanded={bubble.reactionsOpen}
            onclick={bubble.toggleReactions}
            class={ACTION_BUTTON}
          >
            <Icon name="sentiment_satisfied" class="h-4 w-4" />
          </button>
        {/if}
        {#if hasMenu}
          <button
            type="button"
            aria-label="Más opciones"
            title="Más opciones"
            aria-haspopup="menu"
            aria-expanded={bubble.contextOpen}
            onclick={bubble.openMore}
            class={ACTION_BUTTON}
          >
            <Icon name="more_horiz" class="h-4 w-4" />
          </button>
        {/if}
      </div>
    {/if}
    {#if bubble.pickerOpen}
      <EmojiPicker onpick={bubble.pickFromPicker} onclose={bubble.closePicker} />
    {/if}
  </div>
  <SendFailure {message} {retrying} {onretry} />
  <AttachmentStatus {message} {onretry} />
  {#if message.reactions.length > 0 || bubble.reactionsOpen}
    <div class="-mt-3 z-10 {fromMe ? 'mr-gutter-md' : 'ml-gutter-md'}">
      <ReactionBar
        reactions={message.reactions}
        popped={bubble.popped}
        onpopped={bubble.clearPopped}
        align={fromMe ? 'right' : 'left'}
        open={bubble.reactionsOpen}
        interactive={canReact}
        anchor={bubbleEl}
        onclose={bubble.closeReactions}
        onpick={(emoji) => onreact(emoji)}
        onmore={bubble.openPicker}
      />
    </div>
  {/if}
  <MessageMenu
    open={bubble.contextOpen}
    anchor={bubble.menuAnchor}
    align={fromMe ? 'end' : 'start'}
    {message}
    {group}
    targetId={bubble.viewId}
    onclose={bubble.closeMenu}
    onview={bubble.openViewer}
    onreply={onreply}
    onreact={(emoji) => onreact(emoji)}
    onstar={onstar}
    {readOnly}
    onsave={(item) => saveMediaAs(isTauriRuntime(), item)}
    onopenpicker={bubble.openPicker}
  />
</div>

<style>
  .msg-with-link-out { max-width: min(100%, 372px); } .msg-with-link-in { max-width: min(100%, 364px); }
  /* El contenedor de la cápsula mide lo mismo que la burbuja con enlace. */
  .msg-wrap-link-out { max-width: min(72%, 372px); } .msg-wrap-link-in { max-width: min(72%, 364px); }
  .msg-text {
    font-size: calc(14px * var(--app-text-scale, 1));
    line-height: calc(20px * var(--app-text-scale, 1));
  }

  .msg-text :global(p) {
    overflow-wrap: anywhere;
  }

  .msg-author {
    min-width: 0;
    font-size: calc(12px * var(--app-text-scale, 1));
    line-height: calc(16px * var(--app-text-scale, 1));
    font-weight: 600;
  }

  /* El sticker no tiene burbuja: el nombre lleva su propio fondo. */
  .msg-author-chip {
    background-color: var(--color-surface-container-highest);
  }

  .msg-meta {
    font-size: calc(12px * var(--app-text-scale, 1));
    line-height: calc(16px * var(--app-text-scale, 1));
  }
</style>
