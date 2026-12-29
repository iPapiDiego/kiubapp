<script lang="ts">
  import { chatMediaViewer } from '../../../scripts/chat-media-viewer';
  import { onMount, untrack } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { clientIdFromMessageId } from '../../../scripts/conversation-outbox';
  import { formatClock, textDirection } from '../../../scripts/conversation-logic';
  import { saveMediaAs } from '../../../scripts/conversation-media';
  import { placeFloatingBar, resolveLayerBounds } from '../../../scripts/floating-placement';
  import { messageActionBar, type MenuAnchor } from '../../../scripts/message-menu';
  import {
    readReadReceipts,
    subscribeReadReceipts,
    visibleReceiptStatus,
  } from '../../../scripts/receipts-preference';
  import { freshReactions } from '../../../scripts/message-motion';
  import Icon from '../../ui/Icon.svelte';
  import { openPerson } from '../../../scripts/chat-info-panel.svelte';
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

  type StatusIcon = '' | 'schedule' | 'done' | 'done_all' | 'error';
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
  let capsuleEl = $state<HTMLDivElement | null>(null);
  let reactButtonEl = $state<HTMLButtonElement | null>(null);
  let reactionOpen = $state(false);
  let contextOpen = $state(false);
  let pickerOpen = $state(false);
  let menuAnchor = $state<MenuAnchor | null>(null);
  let capsuleStyle = $state('');
  let hovered = $state(false);
  let focused = $state(false);
  let readReceipts = $state(readReadReceipts());
  let opener: HTMLElement | null = null;
  // Foto de un grupo sobre la que se abrió el menú; null = la del mensaje.
  let viewId = $state<string | null>(null);
  let placeFrame: number | null = null;

  onMount(() => subscribeReadReceipts((enabled) => {
    readReceipts = enabled;
  }));

  // Solo rebotan las reacciones que cambian con la fila montada, no al reciclarla.
  let popped = $state<string[]>([]);
  let knownReactions = untrack(() => message.reactions);
  $effect.pre(() => {
    const next = message.reactions;
    untrack(() => {
      const fresh = freshReactions(knownReactions, next);
      knownReactions = next;
      if (fresh.length > 0) popped = fresh;
    });
  });

  const fromMe = $derived(message.from_me);
  const senderName = $derived(author === 'first' ? authorName(message) : '');
  const isText = $derived(message.kind === 'text');
  const hasLink = $derived(isText && Boolean(message.link));
  const isWaiting = $derived(message.kind === 'waiting');
  const direction = $derived(isText ? textDirection(message.text) : 'ltr');
  const isMedia = $derived(
    message.kind !== 'text' && message.kind !== 'deleted' && message.kind !== 'system' && !isWaiting,
  );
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
    const base = isText || isWaiting
      ? 'flex min-w-0 max-w-full flex-wrap items-end justify-start gap-x-gutter-sm gap-y-gutter-xs rounded-xl text-on-surface '
      : 'flex min-w-0 flex-col gap-gutter-xs rounded-xl text-on-surface ';
    const width = photoGroup ? 'w-[444px] max-w-full ' : '';
    const linkWidth = hasLink ? (fromMe ? 'msg-with-link-out ' : 'msg-with-link-in ') : '';
    return fromMe
      ? `${base}${width}${linkWidth}glass-bubble-out px-gutter-lg py-gutter-md rounded-br-sm`
      : `${base}${width}${linkWidth}glass-bubble-in p-gutter-md rounded-bl-sm`;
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
    `msg-meta inline-flex shrink-0 items-center gap-1 px-gutter-xs font-body text-body-sm tabular-nums ` +
      (fromMe ? 'text-on-secondary-container' : 'text-on-surface-variant'),
  );
  const bar = $derived(messageActionBar(message, { readOnly }));
  const canReply = $derived(bar.reply);
  const canReact = $derived(bar.react);
  const hasMenu = $derived(bar.menu);
  const showBar = $derived(canReply || hasMenu);
  const reactionsOpen = $derived(reactionOpen && canReact);
  const actionsOpen = $derived(reactionsOpen || contextOpen || pickerOpen);
  const barVisibility = $derived(actionsOpen
    ? 'opacity-100 pointer-events-auto'
    : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto '
      + 'group-focus-within:opacity-100 group-focus-within:pointer-events-auto');

  function placeCapsule(): void {
    const inner = innerEl;
    const capsule = capsuleEl;
    if (!inner || !capsule) return;
    const bubble = inner.getBoundingClientRect();
    const log = inner.closest<HTMLElement>('[role="log"]');
    const viewport = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    const preferred = log ? log.getBoundingClientRect() : viewport;
    const size = { width: capsule.offsetWidth, height: capsule.offsetHeight };
    const bounds = resolveLayerBounds(size, preferred, viewport);
    const pos = placeFloatingBar({
      bubble,
      bounds,
      size,
      side: fromMe ? 'left' : 'right',
      gap: 6,
      margin: 8,
    });
    capsuleStyle = `left: ${Math.round(pos.left - bubble.left)}px; `
      + `top: ${Math.round(pos.top - bubble.top)}px;`;
  }

  function schedulePlace(): void {
    if (placeFrame !== null) return;
    placeFrame = requestAnimationFrame(() => {
      placeFrame = null;
      placeCapsule();
    });
  }

  $effect(() => {
    const targets: HTMLElement[] = [];
    if (innerEl) targets.push(innerEl);
    if (capsuleEl) targets.push(capsuleEl);
    if (targets.length === 0) return;
    const observer = new ResizeObserver(() => placeCapsule());
    for (const target of targets) observer.observe(target);
    placeCapsule();
    return () => observer.disconnect();
  });

  $effect(() => {
    const active = hovered || focused || actionsOpen;
    if (!active) return;
    const onScroll = (): void => schedulePlace();
    const onResize = (): void => schedulePlace();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    placeCapsule();
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      if (placeFrame !== null) {
        cancelAnimationFrame(placeFrame);
        placeFrame = null;
      }
    };
  });

  function onMouseEnter(): void {
    hovered = true;
    placeCapsule();
  }

  function onMouseLeave(): void {
    hovered = false;
  }

  function onFocusIn(): void {
    focused = true;
    placeCapsule();
  }

  function onFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (!(next instanceof Node) || !rootEl?.contains(next)) focused = false;
  }

  function openAuthor(): void {
    // Terminar de seleccionar texto no abre la ficha.
    if (!window.getSelection()?.toString()) openPerson(message.sender_jid, authorName(message), message.chat_jid);
  }

  function toggleReactions(): void {
    if (!canReact) return;
    reactionOpen = !reactionOpen;
    if (reactionOpen) {
      contextOpen = false;
      opener = null;
    }
  }

  function closeReactions(): void {
    reactionOpen = false;
    reactButtonEl?.focus({ preventScroll: true });
  }

  function openPicker(): void {
    pickerOpen = true;
  }

  function pickFromPicker(emoji: string): void {
    const fromReactions = reactionsOpen;
    pickerOpen = false;
    reactionOpen = false;
    onreact(emoji);
    if (contextOpen) {
      closeMenu();
    } else if (fromReactions) {
      queueMicrotask(() => reactButtonEl?.focus({ preventScroll: true }));
    }
  }

  function openMore(event: MouseEvent): void {
    if (!hasMenu) return;
    const button = event.currentTarget as HTMLElement;
    opener = button;
    menuAnchor = { kind: 'rect', rect: button.getBoundingClientRect() };
    reactionOpen = false;
    pickerOpen = false;
    viewId = null;
    contextOpen = true;
  }

  /** Id de la foto pulsada dentro de la cuadrícula de un grupo. */
  function tileId(target: EventTarget | null): string | null {
    const tile = target instanceof Element ? target.closest('.grid-cols-2 > *') : null;
    if (!group || !tile?.parentElement || !innerEl?.contains(tile)) return null;
    return group[Array.from(tile.parentElement.children).indexOf(tile)]?.id ?? null;
  }

  function openContext(event: MouseEvent): void {
    event.preventDefault();
    if (!hasMenu) return;
    opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (event.clientX === 0 && event.clientY === 0 && event.target instanceof Element) {
      menuAnchor = { kind: 'rect', rect: event.target.getBoundingClientRect() };
    } else {
      menuAnchor = { kind: 'point', x: event.clientX, y: event.clientY };
    }
    viewId = tileId(event.target);
    reactionOpen = false;
    pickerOpen = false;
    contextOpen = true;
  }

  function closeMenu(): void {
    contextOpen = false;
    const target = opener;
    opener = null;
    if (target?.isConnected) target.focus({ preventScroll: true });
  }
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
  onmouseenter={onMouseEnter}
  onmouseleave={onMouseLeave}
  onfocusin={onFocusIn}
  onfocusout={onFocusOut}
  oncontextmenu={openContext}
>
  {#if senderName}
    <AuthorAvatar jid={message.sender_jid} name={senderName} onopen={openAuthor} />
  {/if}
  <div bind:this={innerEl} class="relative flex max-w-[72%] items-end gap-gutter-sm">
    <div class={bubbleClass} dir={isText ? direction : undefined} data-private>
      {#if senderName}
        <button type="button" onclick={openAuthor}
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
        class="absolute z-10 inline-flex items-center gap-0.5 rounded-full glass-button p-0.5
          transition-opacity duration-state-change motion-reduce:transition-none {barVisibility}"
        style={capsuleStyle}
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
            aria-expanded={reactionsOpen}
            onclick={toggleReactions}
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
            aria-expanded={contextOpen}
            onclick={openMore}
            class={ACTION_BUTTON}
          >
            <Icon name="more_horiz" class="h-4 w-4" />
          </button>
        {/if}
      </div>
    {/if}
    {#if pickerOpen}
      <EmojiPicker onpick={pickFromPicker} onclose={() => (pickerOpen = false)} />
    {/if}
  </div>
  <SendFailure {message} {retrying} {onretry} />
  <AttachmentStatus {message} {onretry} />
  {#if message.reactions.length > 0 || reactionsOpen}
    <div class="-mt-3 z-10 {fromMe ? 'mr-gutter-md' : 'ml-gutter-md'}">
      <ReactionBar
        reactions={message.reactions}
        {popped}
        onpopped={() => (popped = [])}
        align={fromMe ? 'right' : 'left'}
        open={reactionsOpen}
        interactive={canReact}
        anchor={innerEl}
        onclose={closeReactions}
        onpick={(emoji) => onreact(emoji)}
        onmore={openPicker}
      />
    </div>
  {/if}
  <MessageMenu
    open={contextOpen}
    anchor={menuAnchor}
    align={fromMe ? 'end' : 'start'}
    {message}
    {group}
    targetId={viewId}
    onclose={closeMenu}
    onview={() => void chatMediaViewer.openMedia(message.chat_jid, viewId ?? message.id)}
    onreply={onreply}
    onreact={(emoji) => onreact(emoji)}
    onstar={onstar}
    {readOnly}
    onsave={(item) => saveMediaAs(isTauriRuntime(), item)}
    onopenpicker={openPicker}
  />
</div>

<style>
  /* La burbuja con tarjeta se ajusta al ancho de la tarjeta (340 px) más su relleno. */
  .msg-with-link-out {
    max-width: min(100%, 372px);
  }

  .msg-with-link-in {
    max-width: min(100%, 364px);
  }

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
