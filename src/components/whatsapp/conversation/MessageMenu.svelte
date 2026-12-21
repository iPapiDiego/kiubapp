<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { copyTextFor } from '../../../scripts/conversation-media';
  import Icon from '../../ui/Icon.svelte';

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
    + 'text-on-surface hover:bg-surface-container-high focus:bg-surface-container-high '
    + 'focus-visible:outline-primary disabled:cursor-default disabled:opacity-40';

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
    class="glass-menu fixed z-50 flex w-56 flex-col gap-0.5 rounded-xl p-gutter-xs"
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
          <Icon name="reply" class="h-4 w-4" />Responder</span>
      </button>
      <button
        type="button"
        role="menuitem"
        aria-expanded={reactOpen}
        class={ITEM}
        onclick={() => (reactOpen = !reactOpen)}
      >
        <span class="flex items-center gap-gutter-sm">
          <Icon name="sentiment_satisfied" class="h-4 w-4" />Reaccionar</span>
      </button>
      {#if reactOpen}
        <div class="grid grid-cols-6 gap-1 px-gutter-xs py-gutter-xs" role="group" aria-label="Emojis">
          {#each EMOJIS as emoji (emoji)}
            <button
              type="button"
              aria-label={`Reaccionar con ${emoji}`}
              onclick={() => { onreact(emoji); onclose(); }}
              class="inline-flex h-8 w-8 items-center justify-center rounded-full text-title-lg
                hover:bg-surface-container-high focus-visible:bg-surface-container-high
                focus-visible:outline-primary"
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
          <Icon name="star" class="h-4 w-4 {message.starred ? 'text-primary' : ''}" />
          {message.starred ? 'Quitar de destacados' : 'Destacar'}</span>
      </button>
    {/if}
    <button type="button" role="menuitem" class={ITEM} disabled={!copyable} onclick={copy}>
      <span class="flex items-center gap-gutter-sm">
        <Icon name="content_copy" class="h-4 w-4" />{copied ? 'Copiado' : 'Copiar texto'}</span>
    </button>
    <button
      type="button"
      role="menuitem"
      class={ITEM}
      disabled={!hasMedia}
      onclick={() => { onclose(); void onsave(message); }}
    >
      <span class="flex items-center gap-gutter-sm">
        <Icon name="download" class="h-4 w-4" />Guardar como</span>
    </button>
  </div>
{/if}
