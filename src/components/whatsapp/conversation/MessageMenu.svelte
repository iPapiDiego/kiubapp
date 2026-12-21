<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { copyTextFor } from '../../../scripts/conversation-media';

  interface Props {
    open: boolean;
    x: number;
    y: number;
    message: Message;
    onclose: () => void;
    onreply: (message: Message) => void;
    onreact: (emoji: string) => void;
    onstar: (message: Message) => void;
    onsave: (message: Message) => Promise<boolean> | boolean;
    readOnly?: boolean;
  }
  let { open, x, y, message, onclose, onreply, onreact, onstar, onsave, readOnly = false }: Props = $props();

  const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
  const ITEM = 'w-full rounded-lg px-gutter-md py-gutter-sm text-left font-label text-label-lg '
    + 'text-on-surface hover:bg-surface-container-high disabled:cursor-default disabled:opacity-40';
  const ICON = {
    reply: 'M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z',
    smile:
      'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 '
      + '11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm3.5-9c.83 '
      + '0 1.5-.67 1.5-1.5S16.33 8 15.5 8 14 8.67 14 9.5s.67 1.5 1.5 1.5zm-7 0c.83 0 '
      + '1.5-.67 1.5-1.5S9.33 8 8.5 8 7 8.67 7 9.5 7.67 11 8.5 11zm3.5 6.5c2.33 0 '
      + '4.31-1.46 5.11-3.5H6.89c.8 2.04 2.78 3.5 5.11 3.5z',
    star:
      'M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z',
    copy:
      'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 '
      + '0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z',
    save:
      'M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z',
  };

  let reactOpen = $state(false);
  let copied = $state(false);
  const hasMine = $derived(message.reactions.some((reaction) => reaction.from_me));
  const copyable = $derived(copyTextFor(message).length > 0);
  const hasMedia = $derived(message.media !== null);

  $effect(() => {
    if (!open) {
      reactOpen = false;
      copied = false;
    }
  });

  function onKey(event: KeyboardEvent): void {
    if (open && event.key === 'Escape') onclose();
  }

  async function copy(): Promise<void> {
    const text = copyTextFor(message);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      copied = false;
    }
  }
</script>

<svelte:window onkeydown={onKey} />

{#if open}
  <button
    type="button"
    tabindex="-1"
    aria-label="Cerrar menú del mensaje"
    class="fixed inset-0 z-40 cursor-default"
    onclick={onclose}
  ></button>
  <div
    role="menu"
    aria-label="Opciones del mensaje"
    class="fixed z-50 flex w-56 flex-col gap-0.5 rounded-xl border border-glass-specular/90
      bg-surface-container-lowest/90 p-gutter-xs shadow-lg backdrop-blur-xl"
    style={`left: ${x}px; top: ${y}px`}
  >
    {#if !readOnly}
      <button
        type="button"
        role="menuitem"
        class={ITEM}
        onclick={() => { onreply(message); onclose(); }}
      >
        <span class="flex items-center gap-gutter-sm">
          <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.reply} />
          </svg>Responder</span>
      </button>
      <button
        type="button"
        role="menuitem"
        aria-expanded={reactOpen}
        class={ITEM}
        onclick={() => (reactOpen = !reactOpen)}
      >
        <span class="flex items-center gap-gutter-sm">
          <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.smile} />
          </svg>Reaccionar</span>
      </button>
      {#if reactOpen}
        <div class="grid grid-cols-6 gap-1 px-gutter-xs py-gutter-xs" role="group" aria-label="Emojis">
          {#each EMOJIS as emoji (emoji)}
            <button
              type="button"
              aria-label={`Reaccionar con ${emoji}`}
              onclick={() => { onreact(emoji); onclose(); }}
              class="inline-flex h-8 w-8 items-center justify-center rounded-full text-title-lg
                hover:bg-surface-container-high"
            >{emoji}</button>
          {/each}
        </div>
        {#if hasMine}
          <button
            type="button"
            role="menuitem"
            class={ITEM}
            onclick={() => { onreact(''); onclose(); }}
          >Quitar reacción</button>
        {/if}
      {/if}
      <button
        type="button"
        role="menuitem"
        class={ITEM}
        onclick={() => { onstar(message); onclose(); }}
      >
        <span class="flex items-center gap-gutter-sm">
          <svg class="h-4 w-4 {message.starred ? 'text-primary' : ''}" viewBox="0 0 24 24"
            fill="currentColor" aria-hidden="true">
            <path d={ICON.star} />
          </svg>{message.starred ? 'Quitar de destacados' : 'Destacar'}</span>
      </button>
    {/if}
    <button type="button" role="menuitem" class={ITEM} disabled={!copyable} onclick={copy}>
      <span class="flex items-center gap-gutter-sm">
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.copy} />
        </svg>{copied ? 'Copiado' : 'Copiar texto'}</span>
    </button>
    <button
      type="button"
      role="menuitem"
      class={ITEM}
      disabled={!hasMedia}
      onclick={() => { onclose(); void onsave(message); }}
    >
      <span class="flex items-center gap-gutter-sm">
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.save} />
        </svg>Guardar como</span>
    </button>
  </div>
{/if}
