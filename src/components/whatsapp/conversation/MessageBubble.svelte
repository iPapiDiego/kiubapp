<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { formatClock } from '../../../scripts/conversation-logic';
  import { saveMediaAs } from '../../../scripts/conversation-media';
  import { placeFloatingBar, resolveLayerBounds } from '../../../scripts/floating-placement';
  import { messageActionBar, type MenuAnchor } from '../../../scripts/message-menu';
  import {
    readReadReceipts,
    subscribeReadReceipts,
    visibleReceiptStatus,
  } from '../../../scripts/receipts-preference';
  import Icon from '../../ui/Icon.svelte';
  import EmojiPicker from './EmojiPicker.svelte';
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
  let placeFrame: number | null = null;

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
    contextOpen = true;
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
  bind:this={rootEl}
  class="group relative flex w-full flex-col gap-gutter-xs
    {fromMe ? 'items-end' : 'items-start'}"
  onmouseenter={onMouseEnter}
  onmouseleave={onMouseLeave}
  onfocusin={onFocusIn}
  onfocusout={onFocusOut}
  oncontextmenu={openContext}
>
  <div bind:this={innerEl} class="relative flex max-w-[72%] items-end gap-gutter-sm">
    <div class={bubbleClass}>
      {#if message.quoted}
        <QuotedPreview
          senderName={message.quoted.sender_name}
          preview={message.quoted.preview}
          quotedId={message.quoted.id}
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
  {#if message.reactions.length > 0 || reactionsOpen}
    <div class="-mt-3 z-10 {fromMe ? 'mr-gutter-md' : 'ml-gutter-md'}">
      <ReactionBar
        reactions={message.reactions}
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
    onclose={closeMenu}
    onreply={onreply}
    onreact={(emoji) => onreact(emoji)}
    onstar={onstar}
    {readOnly}
    onsave={(item) => saveMediaAs(isTauriRuntime(), item)}
    onopenpicker={openPicker}
  />
</div>
