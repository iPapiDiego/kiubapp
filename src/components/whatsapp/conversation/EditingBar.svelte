<script lang="ts">
  import Icon from '../../ui/Icon.svelte';

  let { preview, oncancel }: { preview: string; oncancel: () => void } = $props();
</script>

<div class="glass-float mb-gutter-xs flex items-center justify-between gap-gutter-sm rounded-2xl px-gutter-md py-gutter-xs">
  <p role="status" data-private class="min-w-0 flex-1 truncate font-body text-body-sm text-on-surface">
    <span class="font-label text-primary">Editando</span> · {preview}
  </p>
  <button type="button" aria-label="Cancelar edición" title="Cancelar edición (Esc)" onclick={oncancel}
    class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-on-surface-variant
      hover:bg-surface-container-high hover:text-on-surface focus-visible:outline-2
      focus-visible:outline-offset-2 focus-visible:outline-primary">
    <Icon name="close" class="h-4 w-4" />
  </button>
</div>
