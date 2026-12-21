<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import {
    formatFileSize, openDocumentSafely, saveMediaAs,
  } from '../../../scripts/conversation-media';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';

  interface Props {
    message: Message;
  }
  let { message }: Props = $props();

  const ICON = {
    document:
      'M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 '
      + '16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z',
  };
  const native = isTauriRuntime();
  const media = $derived(message.media);
  const name = $derived(media?.file_name || 'Documento');
  const size = $derived(formatFileSize(media?.size ?? 0));
  const progress = $derived(mediaUi.progress[message.id] ?? null);

  let busy = $state<'open' | 'save' | null>(null);
  let failed = $state<'open' | 'save' | null>(null);

  async function run(action: 'open' | 'save'): Promise<void> {
    if (busy) return;
    failed = null;
    busy = action;
    try {
      if (action === 'open') await openDocumentSafely(native, message);
      else await saveMediaAs(native, message);
    } catch {
      failed = action;
    } finally {
      busy = null;
    }
  }
</script>

<div class="flex max-w-72 flex-col gap-gutter-xs">
  <div
    class="flex items-center gap-gutter-sm rounded-lg border border-glass-specular/80
      bg-surface-container-lowest/55 px-gutter-md py-gutter-md"
  >
    <span
      class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full
        bg-primary/15 text-primary"
    >
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.document} />
      </svg>
    </span>
    <div class="flex min-w-0 flex-1 flex-col">
      <span class="truncate font-label text-label-md text-on-surface">{name}</span>
      <span class="font-body text-body-sm text-on-surface-variant">
        {size}{#if busy} · {progress?.percent ?? 0}%{/if}
      </span>
    </div>
  </div>
  <div class="flex flex-wrap items-center gap-gutter-xs">
    <button
      type="button"
      aria-label={`Abrir ${name}`}
      onclick={() => void run('open')}
      class="rounded-full border border-glass-specular/80 bg-surface-container-lowest/75
        px-gutter-md py-gutter-xs font-label text-label-sm text-primary shadow-sm
        hover:bg-surface-container-high"
    >Abrir</button>
    <button
      type="button"
      aria-label={`Guardar ${name} como`}
      onclick={() => void run('save')}
      class="rounded-full border border-glass-specular/80 bg-surface-container-lowest/75
        px-gutter-md py-gutter-xs font-label text-label-sm text-on-surface shadow-sm
        hover:bg-surface-container-high"
    >Guardar como</button>
  </div>
  {#if failed}
    <div class="flex items-center gap-gutter-sm">
      <span class="font-body text-body-sm text-error">No se pudo abrir el documento</span>
      <button
        type="button"
        onclick={() => void run(failed ?? 'open')}
        class="rounded-full border border-glass-specular/80 bg-surface-container-lowest
          px-gutter-sm py-0.5 font-label text-label-sm text-primary hover:bg-surface-container-high"
      >Reintentar</button>
    </div>
  {/if}
</div>
