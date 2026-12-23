<script lang="ts">
  import type { Reaction } from '../../../types/wa';
  import { QUICK_REACTIONS, myReactionEmoji } from '../../../scripts/conversation-reactions';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    reactions: Reaction[];
    onpick: (emoji: string) => void;
    onmore: () => void;
  }
  let { reactions, onpick, onmore }: Props = $props();

  const mine = $derived(myReactionEmoji(reactions));
  const QUICK_BUTTON = 'inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full '
    + 'text-title-md transition-colors duration-state-change hover:bg-surface-container-high '
    + 'focus-visible:bg-surface-container-high focus-visible:outline-primary tap-pop emoji-in';
</script>

<div class="flex items-center gap-0.5">
  {#each QUICK_REACTIONS as emoji, index (emoji)}
    <button
      type="button"
      aria-label={`Reaccionar con ${emoji}`}
      title={`Reaccionar con ${emoji}`}
      aria-pressed={mine === emoji}
      style={`--i: ${index}`}
      onclick={() => onpick(emoji)}
      class="{QUICK_BUTTON} {mine === emoji
        ? 'bg-secondary-container text-on-secondary-container shadow-sm'
        : 'text-on-surface'}"
    >{emoji}</button>
  {/each}
  <button
    type="button"
    aria-label="Más reacciones"
    title="Más reacciones"
    onclick={onmore}
    class="{QUICK_BUTTON} text-on-surface-variant hover:text-on-surface"
  >
    <Icon name="add" class="h-4 w-4" />
  </button>
</div>
