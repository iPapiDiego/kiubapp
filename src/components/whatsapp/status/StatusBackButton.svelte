<script lang="ts">
  import Icon from '../../ui/Icon.svelte';

  interface Props { onback: () => void }
  let { onback }: Props = $props();
</script>

<button
  type="button"
  onclick={onback}
  title="Volver al chat"
  aria-label="Volver al chat"
  class="glass-button inline-flex h-9 shrink-0 items-center gap-gutter-xs rounded-full
    px-gutter-md text-on-surface transition-all duration-state-change active:scale-95
    focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
>
  <Icon name="arrow_back" class="h-[18px] w-[18px]" />
  <span class="font-label text-label-md">Volver al chat</span>
</button>
