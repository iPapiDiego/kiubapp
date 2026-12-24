<script lang="ts">
  import { forwardedLabel } from '../../../scripts/forward-logic';
  import Icon from '../../ui/Icon.svelte';

  let { score, fromMe }: { score: number | undefined; fromMe: boolean } = $props();
  const label = $derived(forwardedLabel(score));
</script>

{#if label}
  <p class="forwarded flex w-full shrink-0 items-center gap-1 px-gutter-xs font-body italic
    {fromMe ? 'text-on-secondary-container' : 'text-on-surface-variant'}">
    <Icon name="forward" class="h-3.5 w-3.5 shrink-0" />
    <span class="min-w-0">{label}</span>
  </p>
{/if}

<style>
  .forwarded {
    font-size: calc(12px * var(--app-text-scale, 1));
    line-height: calc(16px * var(--app-text-scale, 1));
  }
</style>
