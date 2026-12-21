<script lang="ts">
  import type { Reaction } from '../../../types/wa';

  interface Props {
    reactions: Reaction[];
    fromMe: boolean;
    align?: 'left' | 'right';
    open: boolean;
    onclose: () => void;
    onpick: (emoji: string) => void;
  }
  let { reactions, fromMe, align = 'left', open, onclose, onpick }: Props = $props();

  const EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏'];
  const hasMine = $derived(reactions.some((reaction) => reaction.from_me));
</script>

<div
  class="relative flex flex-wrap items-center gap-gutter-xs
    {align === 'right' ? 'justify-end' : ''}"
>
  {#each reactions as reaction (reaction.emoji)}
    <span
      class="inline-flex items-center gap-1 rounded-full border border-glass-specular
        bg-surface-container-lowest/90 px-gutter-sm py-0.5 shadow-sm backdrop-blur-xl
        {reaction.from_me ? 'ring-1 ring-primary/60' : ''}"
    >
      <span class="font-label text-label-sm">{reaction.emoji}</span>
      <span class="font-label text-label-sm tabular-nums text-on-surface">{reaction.count}</span>
    </span>
  {/each}
  {#if open}
    <button
      type="button"
      tabindex="-1"
      aria-label="Cerrar reacciones"
      class="fixed inset-0 z-20 cursor-default"
      onclick={onclose}
    ></button>
    <div
      role="menu"
      aria-label="Reacciones"
      class="absolute bottom-full z-30 mb-gutter-xs flex items-center gap-1 rounded-full
        border border-glass-specular/90 bg-surface-container-lowest/90 p-gutter-xs shadow-lg
        backdrop-blur-xl {align === 'right' ? 'right-0' : 'left-0'}"
    >
      {#each EMOJIS as emoji (emoji)}
        <button
          type="button"
          role="menuitem"
          aria-label={`Reaccionar con ${emoji}`}
          onclick={() => { onpick(emoji); onclose(); }}
          class="inline-flex h-8 w-8 items-center justify-center rounded-full text-title-lg
            hover:bg-surface-container-high"
        >{emoji}</button>
      {/each}
      {#if hasMine}
        <button
          type="button"
          role="menuitem"
          onclick={() => { onpick(''); onclose(); }}
          class="whitespace-nowrap rounded-full px-gutter-sm py-gutter-xs font-label
            text-label-sm text-on-surface-variant hover:bg-surface-container-high"
        >Quitar</button>
      {/if}
    </div>
  {/if}
</div>
