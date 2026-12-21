<script lang="ts">
  import { SEND_KINDS, type SendKind } from '../../../scripts/conversation-media';

  interface Props {
    count: number;
    busy: boolean;
    onpick: (kind: SendKind) => void;
    ondismiss: () => void;
  }
  let { count, busy, onpick, ondismiss }: Props = $props();

  const ICON_CLOSE =
    'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 '
    + '19 19 17.59 13.41 12z';
</script>

<div
  class="mb-gutter-xs flex flex-wrap items-center justify-between gap-gutter-sm rounded-2xl
    border border-glass-specular/85 bg-surface-container-lowest/65 px-gutter-md py-gutter-xs
    shadow-sm backdrop-blur-xl"
>
  <span class="font-body text-body-sm text-on-surface">
    {count} archivo(s) soltados: elige el tipo
  </span>
  <div class="flex flex-wrap items-center gap-gutter-xs">
    {#each SEND_KINDS as item (item.kind)}
      <button
        type="button"
        disabled={busy}
        onclick={() => onpick(item.kind)}
        class="rounded-full border border-glass-specular/80 bg-surface-container-lowest/75
          px-gutter-sm py-0.5 font-label text-label-sm text-primary hover:bg-surface-container-high
          disabled:cursor-default disabled:opacity-40"
      >{item.label}</button>
    {/each}
    <button
      type="button"
      aria-label="Descartar archivos soltados"
      title="Descartar"
      onclick={ondismiss}
      class="inline-flex h-6 w-6 items-center justify-center rounded-full text-on-surface-variant
        hover:bg-surface-container-high"
    >
      <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON_CLOSE} />
      </svg>
    </button>
  </div>
</div>
