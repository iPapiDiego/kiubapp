<script lang="ts">
  import { isLinux } from '../../scripts/linux-lite';
  import { onMount } from 'svelte';
  import type { Chat, TypingPerson } from '../../types/wa';
  import { isTauriRuntime } from '../../lib/platform';
  import { loadChatAvatar, subscribeChatAvatar } from '../../scripts/chat-avatar';
  import { typingText } from '../../scripts/group-authors';
  import { openChatMenuFromRow } from '../../scripts/chat-menu.svelte';
  import { openBesideFromRowClick } from '../../scripts/split-actions';
  import { chatPreview } from '../../scripts/chat-preview';
  import { mentionPerson } from '../../scripts/mentions.svelte';
  import { mentionText } from '../../scripts/mentions-logic';
  import { lastActivity } from '../../scripts/call-log';
  import { formatChatTime, formatUnread, initialsFor, supportsOnlinePresence } from '../../scripts/chats-logic';
  import {
    readReadReceipts,
    subscribeReadReceipts,
    visibleReceiptStatus,
  } from '../../scripts/receipts-preference';
  import { statusPresence } from '../../scripts/status-presence.svelte';
  import { statusActionLabel, statusRingClass } from '../../scripts/status-presence-logic';
  import { openStatusFromChat } from '../../scripts/status-open';
  import Icon from '../ui/Icon.svelte';
  import { bounce, bounceOnIncrease } from '../../scripts/list-motion';

  interface Props {
    chat: Chat;
    active?: boolean;
    focused?: boolean;
    typing?: boolean;
    /** Solo grupos: quién escribe. */
    typingBy?: TypingPerson[];
    online?: boolean | null;
    now: number;
    optionId?: string;
    onselect?: (jid: string) => void;
  }

  type StatusIcon = '' | 'schedule' | 'done' | 'done_all' | 'error';
  const STATUS_LABEL: Record<string, string> = {
    pending: 'Pendiente de envío',
    sent: 'Enviado',
    delivered: 'Entregado',
    read: 'Leído',
    failed: 'No se pudo enviar',
  };

  let {
    chat,
    active = false,
    focused = false,
    typing = false,
    typingBy,
    online = null,
    now,
    optionId,
    onselect,
  }: Props = $props();

  let avatar = $state<string | null>(null);
  let rowEl = $state<HTMLDivElement | null>(null);
  let requested = false;
  let readReceipts = $state(readReadReceipts());

  onMount(() => subscribeReadReceipts((enabled) => {
    readReceipts = enabled;
  }));

  onMount(() => {
    if (!isTauriRuntime()) return;
    const stop = subscribeChatAvatar(chat.jid, (png) => { avatar = png; });
    return stop;
  });

  onMount(() => {
    if (!isTauriRuntime() || !rowEl) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (requested || !entries.some((entry) => entry.isIntersecting)) return;
        requested = true;
        observer.disconnect();
        void loadChatAvatar(chat.jid);
      },
      { rootMargin: '120px' },
    );
    observer.observe(rowEl);
    return () => observer.disconnect();
  });

  const isUnread = $derived(chat.unread > 0);
  let wasMounted = false;
  onMount(() => { wasMounted = true; });
  /** La insignia que aparece en una fila ya pintada también rebota. */
  function appear(node: HTMLElement): void {
    if (wasMounted) bounce(node);
  }
  const showOnline = $derived(online === true && supportsOnlinePresence(chat.kind));
  const initials = $derived(initialsFor(chat.name));
  const last = $derived(lastActivity(chat));
  const time = $derived(formatChatTime(last?.timestamp ?? 0, now));
  const highlight = $derived(typing || isUnread);
  const preview = $derived(chatPreview(last));
  const previewText = $derived.by(() => {
    if (!last) return 'Sin mensajes';
    if (chat.kind === 'group' && last.sender_name && !last.from_me
      && !preview.text.startsWith(`${last.sender_name}:`)) {
      return `${last.sender_name}: ${preview.text}`;
    }
    return preview.text;
  });
  const lastStatus = $derived(
    last?.from_me ? visibleReceiptStatus(last.status, readReceipts) : null,
  );
  const statusKind = $derived.by((): StatusIcon => {
    if (!lastStatus) return '';
    if (lastStatus === 'pending') return 'schedule';
    if (lastStatus === 'sent') return 'done';
    if (lastStatus === 'delivered' || lastStatus === 'read') return 'done_all';
    if (lastStatus === 'failed') return 'error';
    return '';
  });
  const statusClass = $derived(
    lastStatus === 'failed' ? 'text-error' : lastStatus === 'read' ? 'text-read' : 'text-tick',
  );
  const previewClass = $derived(
    active
      ? 'text-on-surface'
      : typing ? 'text-primary' : isUnread ? 'text-on-surface' : 'text-on-surface-variant',
  );
  const timeClass = $derived(
    active ? 'text-on-surface' : highlight ? 'text-primary' : 'text-on-surface-variant',
  );
  const avatarClass = $derived(
    chat.kind === 'group'
      ? 'bg-primary-container text-on-primary-container'
      : 'bg-secondary-container text-on-secondary-container',
  );
  const statusTone = $derived(statusPresence.tone(chat.jid));
  const ringClass = $derived(statusRingClass(statusTone));
  const avatarKind = $derived(avatar || !isTauriRuntime() ? 'photo' : 'none');
  const rowClass = $derived.by(() => {
    const base = 'chat-row select-none flex h-full w-full items-center gap-gutter-sm px-gutter-md py-gutter-sm '
      + 'rounded-lg text-left transition-colors duration-state-change border ';
    if (active) {
      const ring = focused ? 'ring-2 ring-inset ring-primary/60' : 'ring-1 ring-inset ring-glass-specular/50';
      return `${base} glass-row-active ${ring}`;
    }
    if (focused) {
      return `${base} glass-tint [--glass-tint-o:50%] border-glass-specular/70 `
        + 'ring-1 ring-inset ring-primary/40';
    }
    return `${base} border-transparent group-hover/chatrow:bg-surface-container-lowest/50 `
      + 'group-hover/chatrow:border-glass-specular/70';
  });

  function openStatus(event: MouseEvent): void {
    event.stopPropagation();
    openStatusFromChat(chat.jid, event.currentTarget as HTMLElement);
  }
</script>

<div
  bind:this={rowEl}
  role="presentation"
  data-private
  class="group/chatrow relative h-full w-full"
  oncontextmenu={(event) => openChatMenuFromRow(event, chat, () => onselect?.(chat.jid))}
>
  <div
    id={optionId}
    role="option"
    aria-selected={active}
    tabindex="-1"
    class={rowClass}
    onclick={(event) => { if (!openBesideFromRowClick(event, chat)) onselect?.(chat.jid); }}
  >
    <div class="relative shrink-0">
      <div
        data-avatar={avatarKind}
        class="flex h-11 w-11 items-center justify-center overflow-hidden rounded-full
          border-2 border-glass-specular/90 shadow-sm {avatarClass} {ringClass}"
      >
        {#if avatar}
          <img src={avatar} alt="" decoding={isLinux() ? 'async' : 'auto'} class="h-full w-full object-cover" />
        {:else}
          <span class="font-title text-title-md">{initials}</span>
        {/if}
      </div>
      {#if showOnline}
        <span
          class="absolute bottom-0 right-0 h-3 w-3 rounded-full bg-whatsapp-accent
            border-2 border-surface-container-lowest shadow-sm"
          role="img"
          aria-label="En línea"
        ></span>
      {/if}
    </div>
    <div class="flex min-w-0 flex-1 flex-col gap-0.5">
      <div class="flex items-baseline justify-between gap-gutter-sm">
        <span class="truncate font-title text-title-md text-on-surface">{chat.name}</span>
        <span
          class="shrink-0 font-body text-body-sm tabular-nums {timeClass}"
          >{time}</span
        >
      </div>
      <div class="flex items-center justify-between gap-gutter-sm">
        <span class="flex min-w-0 items-center gap-1 font-body text-body-sm {previewClass}">
          {#if typing}
            <Icon name="edit" class="h-4 w-4 {active ? 'text-on-surface' : 'text-primary'}" />
            <span class="truncate">{typingBy?.length ? typingText(typingBy) : 'Escribiendo…'}</span>
          {:else if last}
            {#if statusKind}
              <Icon
                name={statusKind}
                class="h-4 w-4 shrink-0 {statusClass}"
                label={STATUS_LABEL[lastStatus ?? ''] ?? ''}
              />
            {/if}
            {#if preview.icon}
              <Icon
                name={preview.icon}
                class="h-4 w-4 shrink-0 {active ? 'text-on-surface' : 'text-on-surface-variant'}"
              />
            {/if}
            <span class="truncate">{mentionText(previewText, mentionPerson)}</span>
          {:else}
            <span class="truncate">Sin mensajes</span>
          {/if}
        </span>
        <span class="flex shrink-0 items-center gap-gutter-xs">
          {#if chat.pinned}
            <Icon name="push_pin" class="h-4 w-4 text-primary" label="Fijado" />
          {/if}
          {#if chat.muted}
            <Icon name="volume_off" class="h-4 w-4 text-on-surface-variant" label="Silenciado" />
          {/if}
          {#if isUnread}
            <span
              class="inline-flex h-5 min-w-5 items-center justify-center rounded-full
                bg-primary px-gutter-xs font-label text-label-sm tabular-nums
                text-on-primary shadow-sm"
              aria-label={`${chat.unread} sin leer`}
              use:appear
              use:bounceOnIncrease={chat.unread}
              >{formatUnread(chat.unread)}</span
            >
          {/if}
        </span>
      </div>
    </div>
  </div>
  {#if statusTone}
    <!-- Objetivo propio de la foto: hermano de la opción para no anidar botones en el listbox. -->
    <button
      type="button"
      data-avatar={avatarKind}
      aria-label={statusActionLabel(chat.name, statusTone)}
      title="Ver estado"
      onclick={openStatus}
      class="absolute left-gutter-md top-1/2 z-10 h-11 w-11 -translate-y-1/2 rounded-full
        focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    ></button>
  {/if}
</div>
