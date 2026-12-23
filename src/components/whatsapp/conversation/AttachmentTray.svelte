<script lang="ts">
  import { tick } from 'svelte';
  import { flip } from 'svelte/animate';
  import type { Attachment } from '../../../types/wa';
  import { ATTACHMENT_MAX } from '../../../scripts/attachment-send';
  import { openViewer } from '../../../scripts/conversation-media-state.svelte';
  import { enterOnce, reducedMotion } from '../../../scripts/message-motion';
  import Icon from '../../ui/Icon.svelte';
  import AttachmentCard from './AttachmentCard.svelte';

  interface Props {
    files: Attachment[];
    busy: boolean;
    onadd: () => void;
    onremove: (file: Attachment) => void;
  }
  let { files, busy, onadd, onremove }: Props = $props();

  let list = $state<HTMLUListElement | null>(null);

  /** El foco pasa a la tarjeta vecina para seguir quitando con el teclado. */
  async function remove(file: Attachment, position: number): Promise<void> {
    onremove(file);
    await tick();
    const buttons = list?.querySelectorAll<HTMLButtonElement>('[data-remove]');
    buttons?.[Math.min(position, buttons.length - 1)]?.focus();
  }
</script>

<div use:enterOnce={'bar'} class="glass-float mb-gutter-xs rounded-2xl p-2">
  <ul bind:this={list} aria-label="Adjuntos por enviar" class="flex items-center gap-2 overflow-x-auto p-0.5">
    <!-- El botón de añadir va en la misma lista para recolocarse con las tarjetas. -->
    {#each [...files, null] as file, position (file ? `${file.batchId}:${file.index}` : 'add')}
      <li class="shrink-0" use:enterOnce={'card'} animate:flip={{ duration: reducedMotion() ? 0 : 200 }}>
        {#if file}
          <AttachmentCard {file}
            onopen={() => file.preview && openViewer(file.preview, file.name)}
            onremove={() => void remove(file, position)} />
        {:else}
          <button type="button" aria-label="Añadir más archivos" title="Añadir más archivos"
            aria-haspopup="menu" disabled={busy || files.length >= ATTACHMENT_MAX} onclick={onadd}
            class="glass-field inline-flex h-24 w-16 items-center justify-center rounded-[16px] text-on-surface
              focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary
              disabled:cursor-default disabled:opacity-40">
            <Icon name="add" class="h-6 w-6" />
          </button>
        {/if}
      </li>
    {/each}
  </ul>
</div>
