<script lang="ts">
  import { popButton } from '../../../scripts/message-motion';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    notice: string;
    historical: boolean;
    atBottom: boolean;
    hasRows: boolean;
    onrecent: () => void;
    onbottom: () => void;
  }
  let { notice, historical, atBottom, hasRows, onrecent, onbottom }: Props = $props();
</script>

{#if notice}
  <p
    role="status"
    class="pointer-events-none absolute inset-x-0 bottom-gutter-xl z-30 flex justify-center
      px-gutter-lg"
  >
    <span
      data-private
      class="glass-chip rounded-full px-gutter-md py-gutter-xs font-body text-body-sm
        text-on-surface shadow-sm"
    >{notice}</span>
  </p>
{/if}
{#if historical}
  <button type="button" onclick={onrecent} class="absolute bottom-gutter-md right-gutter-lg z-20 min-h-9 rounded-full bg-primary px-4 text-on-primary shadow-md focus-visible:outline-2 focus-visible:outline-primary">Ir a los mensajes recientes</button>
{:else if !atBottom && hasRows}
  <button
    type="button"
    aria-label="Ir al final"
    title="Ir al final"
    onclick={onbottom} transition:popButton
    class="absolute bottom-gutter-md right-gutter-lg z-20 inline-flex h-10 w-10
      items-center justify-center rounded-full border border-glass-specular bg-primary
      text-on-primary shadow-md"
  >
    <Icon name="arrow_upward" class="h-5 w-5 rotate-180" />
  </button>
{/if}
