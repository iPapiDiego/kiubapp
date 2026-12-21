<script lang="ts">
  import type { DroppedFile } from '../../../types/wa';
  import type { SendKind } from '../../../scripts/conversation-media';
  import Icon from '../../ui/Icon.svelte';
  interface Props {
    files: DroppedFile[];
    busy: boolean;
    onpick: (kind: SendKind) => void;
    ondismiss: () => void;
  }
  let { files, busy, onpick, ondismiss }: Props = $props();
</script>

<div class="glass-field mb-gutter-xs rounded-2xl px-gutter-md py-gutter-xs">
  <ul class="font-body text-body-sm text-on-surface">
    {#each files as file (file.index)}
      <li class="break-all">{file.name}{#if file.error} <span role="alert" class="text-error">{file.error}</span>{/if}</li>
    {/each}
  </ul>
  <div class="flex items-center gap-gutter-xs">
    <button type="button" disabled={busy} onclick={() => onpick('document')}
      class="rounded-full border border-glass-specular/80 px-gutter-sm py-2 text-primary disabled:opacity-40">
      {busy ? 'Enviando…' : 'Enviar archivos'}
    </button>
    <button type="button" disabled={busy} aria-label="Descartar archivos soltados" onclick={ondismiss}
      class="inline-flex h-11 w-11 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high">
      <Icon name="close" class="h-4 w-4" />
    </button>
  </div>
</div>
