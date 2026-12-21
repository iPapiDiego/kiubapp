<script lang="ts">
  import { onMount } from 'svelte';
  import type { Chat } from '../../types/wa';
  import { isTauriRuntime } from '../../lib/platform';
  import { loadChatAvatar } from '../../scripts/chat-avatar';
  import { formatChatTime, formatUnread, initialsFor, supportsOnlinePresence } from '../../scripts/chats-logic';

  interface Props {
    chat: Chat;
    active?: boolean;
    focused?: boolean;
    typing?: boolean;
    online?: boolean | null;
    now: number;
    optionId?: string;
    onselect?: (jid: string) => void;
  }

  let {
    chat,
    active = false,
    focused = false,
    typing = false,
    online = null,
    now,
    optionId,
    onselect,
  }: Props = $props();

  const ICON = {
    edit:
      'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 '
      + '0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
    pin:
      'M16 9V4h1c.55 0 1-.45 1-1s-.45-1-1-1H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 '
      + '1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z',
    mute:
      'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63z'
      + 'm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28'
      + '-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 '
      + '5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-'
      + '1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z',
    clock:
      'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 '
      + '2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-'
      + '13H11v6l5.25 3.15.75-1.23-4.5-2.67z',
    single: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
    double:
      'M18 7l-1.41-1.41-6.34 6.34 1.41 1.41L18 7zm4.24-1.41L11.66 16.17 7.48 12l'
      + '-1.41 1.41L11.66 19l12-12-1.42-1.41zM.41 13.41L6 19l1.41-1.41L1.83 12 .41 13.41z',
  };

  let avatar = $state<string | null>(null);
  let rowEl = $state<HTMLButtonElement | null>(null);
  let requested = false;

  onMount(() => {
    if (!isTauriRuntime() || !rowEl) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (requested || !entries.some((entry) => entry.isIntersecting)) return;
        requested = true;
        observer.disconnect();
        void loadChatAvatar(chat.jid).then((png) => {
          if (png) avatar = png;
        });
      },
      { rootMargin: '120px' },
    );
    observer.observe(rowEl);
    return () => observer.disconnect();
  });

  const isUnread = $derived(chat.unread > 0);
  const showOnline = $derived(online === true && supportsOnlinePresence(chat.kind));
  const initials = $derived(initialsFor(chat.name));
  const time = $derived(formatChatTime(chat.last?.timestamp ?? 0, now));
  const highlight = $derived(typing || isUnread);
  const status = $derived.by((): 'none' | 'clock' | 'single' | 'double' => {
    const last = chat.last;
    if (!last?.from_me || !last.status) return 'none';
    if (last.status === 'pending') return 'clock';
    if (last.status === 'read' || last.status === 'delivered') return 'double';
    return 'single';
  });
  const statusClass = $derived(
    chat.last?.status === 'read'
      ? 'text-primary'
      : chat.last?.status === 'pending'
        ? 'text-outline'
        : 'text-on-surface-variant',
  );
  const previewClass = $derived(
    typing ? 'text-primary' : isUnread ? 'text-on-surface' : 'text-on-surface-variant',
  );
  const avatarClass = $derived(
    chat.kind === 'group'
      ? 'bg-primary-container text-on-primary-container'
      : 'bg-secondary-container text-on-secondary-container',
  );
  const rowClass = $derived.by(() => {
    const base = 'chat-row flex h-full w-full items-center gap-gutter-md p-gutter-md '
      + 'rounded-lg text-left transition-colors duration-state-change';
    if (active) {
      const ring = focused ? 'ring-2 ring-inset ring-primary/60' : 'ring-1 ring-inset ring-glass-specular/50';
      return `${base} bg-surface-container-lowest/70 backdrop-blur-xl `
        + `border border-glass-specular ${ring} shadow-md`;
    }
    if (focused) {
      return `${base} bg-surface-container-lowest/50 border border-glass-specular/70 `
        + 'ring-1 ring-inset ring-primary/40';
    }
    return `${base} hover:bg-surface-container-lowest/50 border border-transparent `
      + 'hover:border-glass-specular/70';
  });
</script>

<button
  bind:this={rowEl}
  type="button"
  role="option"
  id={optionId}
  aria-selected={active}
  tabindex="-1"
  class={rowClass}
  onclick={() => onselect?.(chat.jid)}
>
  <div class="relative shrink-0">
    <div
      class="flex h-12 w-12 items-center justify-center overflow-hidden rounded-full
        border-2 border-glass-specular/90 shadow-sm {avatarClass}"
    >
      {#if avatar}
        <img src={avatar} alt="" class="h-full w-full object-cover" />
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
        class="shrink-0 font-body text-body-sm tabular-nums
          {highlight ? 'text-primary' : 'text-on-surface-variant'}"
        >{time}</span
      >
    </div>
    <div class="flex items-center justify-between gap-gutter-sm">
      <span class="flex min-w-0 items-center gap-1 font-body text-body-sm {previewClass}">
        {#if typing}
          <svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.edit} />
          </svg>
          <span class="truncate">Escribiendo…</span>
        {:else if chat.last}
          {#if status !== 'none'}
            <svg
              class="h-4 w-4 shrink-0 {statusClass}"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d={ICON[status]} />
            </svg>
          {/if}
          <span class="truncate">{chat.last.preview}</span>
        {:else}
          <span class="truncate">Sin mensajes</span>
        {/if}
      </span>
      <span class="flex shrink-0 items-center gap-gutter-xs">
        {#if chat.pinned}
          <span class="inline-flex text-primary" role="img" aria-label="Fijado">
            <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={ICON.pin} />
            </svg>
          </span>
        {/if}
        {#if chat.muted}
          <span
            class="inline-flex text-on-surface-variant"
            role="img"
            aria-label="Silenciado"
          >
            <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d={ICON.mute} />
            </svg>
          </span>
        {/if}
        {#if isUnread}
          <span
            class="inline-flex h-5 min-w-5 items-center justify-center rounded-full
              bg-primary px-gutter-xs font-label text-label-sm tabular-nums
              text-on-primary shadow-sm"
            aria-label={`${chat.unread} sin leer`}
            >{formatUnread(chat.unread)}</span
          >
        {/if}
      </span>
    </div>
  </div>
</button>
