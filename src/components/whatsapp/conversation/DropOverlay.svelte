<script lang="ts">
  import Icon from '../../ui/Icon.svelte';

  let { name }: { name: string } = $props();
</script>

<div aria-live="polite" class="motion-popup pointer-events-none absolute inset-4 z-50 flex flex-col items-center
  justify-center gap-gutter-sm rounded-2xl border-2 border-dashed border-primary glass-tint p-gutter-lg
  [--glass-tint-o:90%] [--glass-tint-color:var(--color-surface-container)] text-on-surface">
  <Icon name="add" class="h-10 w-10 text-primary" />
  <p data-private class="max-w-full truncate font-title text-title-md">Suelta para enviar a {name}</p>
</div>
