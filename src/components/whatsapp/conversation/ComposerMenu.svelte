<script lang="ts">
  import { SEND_KINDS, type SendKind } from '../../../scripts/conversation-media';

  interface Props {
    busy: boolean;
    onpick: (kind: SendKind) => void;
    onclose: () => void;
  }
  let { busy, onpick, onclose }: Props = $props();

  const ITEM = 'rounded-lg px-gutter-md py-gutter-sm text-left font-label text-label-lg '
    + 'text-on-surface hover:bg-surface-container-high disabled:cursor-default disabled:opacity-40';
</script>

<button
  type="button"
  tabindex="-1"
  aria-label="Cerrar menú multimedia"
  class="fixed inset-0 z-20 cursor-default"
  onclick={onclose}
></button>
<div
  role="menu"
  aria-label="Enviar multimedia"
  class="absolute bottom-full left-0 z-30 mb-gutter-xs flex w-44 flex-col gap-0.5
    rounded-xl border border-glass-specular/90 bg-surface-container-lowest/90 p-gutter-xs
    shadow-lg backdrop-blur-xl"
>
  {#each SEND_KINDS as item (item.kind)}
    <button
      type="button"
      role="menuitem"
      disabled={busy}
      onclick={() => onpick(item.kind)}
      class={ITEM}
    >{item.label}</button>
  {/each}
</div>
