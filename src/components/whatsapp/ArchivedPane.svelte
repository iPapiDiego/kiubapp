<script lang="ts">
  import type { Chat } from '../../types/wa';
  import archiveIcon from '../../assets/icons/archive.svg?raw';
  import { formatChatTime, initialsFor } from '../../scripts/chats-logic';

  interface Props {
    chats: Chat[];
    now: number;
    onback: () => void;
  }

  let { chats, now, onback }: Props = $props();

  const ICON = {
    back: 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
  };

  let selectedJid = $state<string | null>(null);
  let listEl = $state<HTMLDivElement | null>(null);

  function handleKey(event: KeyboardEvent): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (!listEl) return;
    const buttons = [
      ...listEl.querySelectorAll<HTMLButtonElement>('button[role="option"]'),
    ];
    if (buttons.length === 0) return;
    event.preventDefault();
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) {
      buttons[event.key === 'ArrowDown' ? 0 : buttons.length - 1]?.focus();
      return;
    }
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    buttons[(current + delta + buttons.length) % buttons.length]?.focus();
  }

  function rowClass(active: boolean): string {
    const base = 'flex w-full items-center gap-gutter-md p-gutter-md rounded-lg '
      + 'text-left transition-colors duration-state-change';
    if (active) {
      return `${base} bg-surface-container-lowest/70 backdrop-blur-xl `
        + 'border border-glass-specular ring-1 ring-glass-specular/50 shadow-md';
    }
    return `${base} hover:bg-surface-container-lowest/50 border border-transparent `
      + 'hover:border-glass-specular/70';
  }
</script>

<div class="flex min-h-0 flex-1 flex-col gap-gutter-md">
  <header class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <div class="flex min-w-0 items-center gap-gutter-sm">
      <button
        type="button"
        aria-label="Volver a chats"
        title="Volver a chats"
        onclick={onback}
        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full
          border border-glass-specular/90 bg-surface-container-lowest/60 text-on-surface
          shadow-sm backdrop-blur-xl hover:bg-surface-container-lowest/90"
      >
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.back} />
        </svg>
      </button>
      <h1 class="font-headline text-headline-lg text-on-surface">Archivados</h1>
    </div>
    <span
      class="shrink-0 rounded-full border border-glass-specular/80 bg-surface-container-lowest/60
        px-gutter-sm py-0.5 font-label text-label-sm tabular-nums text-primary shadow-sm"
      >{chats.length}</span
    >
  </header>

  <div
    class="flex items-center gap-gutter-sm rounded-xl border border-glass-specular/80
      bg-surface-container-lowest/55 p-gutter-md backdrop-blur-md"
  >
    <span
      class="inline-flex h-5 w-5 shrink-0 text-primary [&>svg]:h-full [&>svg]:w-full"
      aria-hidden="true">{@html archiveIcon}</span
    >
    <p class="font-body text-body-sm text-on-surface-variant">
      Estos chats permanecen silenciados cuando llegan mensajes nuevos.
    </p>
  </div>

  <div
    bind:this={listEl}
    role="listbox"
    aria-label="Chats archivados"
    tabindex="0"
    onkeydown={handleKey}
    class="flex min-h-0 flex-1 flex-col gap-gutter-xs overflow-y-auto pr-0.5"
  >
    {#if chats.length === 0}
      <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">
        No hay chats archivados
      </p>
    {:else}
      {#each chats as chat (chat.jid)}
        <button
          type="button"
          role="option"
          aria-selected={selectedJid === chat.jid}
          onclick={() => (selectedJid = chat.jid)}
          class={rowClass(selectedJid === chat.jid)}
        >
          <span
            class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full
              border-2 border-glass-specular/90 bg-primary-container font-title
              text-title-md text-on-primary-container shadow-sm"
            >{initialsFor(chat.name)}</span
          >
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="flex items-baseline justify-between gap-gutter-sm">
              <span class="truncate font-title text-title-md text-on-surface">{chat.name}</span>
              <span
                class="shrink-0 font-mono text-mono-sm tabular-nums text-on-surface-variant"
                >{formatChatTime(chat.last?.timestamp ?? 0, now)}</span
              >
            </span>
            <span class="truncate font-body text-body-sm text-on-surface-variant">
              {chat.last?.preview ?? 'Sin mensajes'}
            </span>
          </span>
        </button>
      {/each}
    {/if}
  </div>
</div>
