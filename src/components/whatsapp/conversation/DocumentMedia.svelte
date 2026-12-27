<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import {
    formatFileSize, openDocumentSafely, saveMediaAs,
  } from '../../../scripts/conversation-media';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import Icon from '../../ui/Icon.svelte';
  import { canOpenDocument, splitFileName } from './document-card';

  interface Props {
    message: Message;
  }
  let { message }: Props = $props();

  const native = isTauriRuntime();
  const media = $derived(message.media);
  const name = $derived(media?.file_name || 'Documento');
  const nameParts = $derived(splitFileName(name));
  const openable = $derived(canOpenDocument(media?.mime));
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
      glass-tint [--glass-tint-o:55%] px-gutter-md py-gutter-md"
  >
    <span
      class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full
        bg-primary/15 text-primary"
    >
      <Icon name="description" class="h-5 w-5" />
    </span>
    <div class="flex min-w-0 flex-1 flex-col">
      <span data-private class="flex min-w-0 font-label text-label-md text-on-surface" title={name}>
        <span class="truncate">{nameParts[0]}</span><span class="shrink-0">{nameParts[1]}</span>
      </span>
      <span data-private class="font-body text-body-sm text-on-surface-variant">
        {size}{#if busy} · {progress?.percent ?? 0}%{/if}
      </span>
    </div>
  </div>
  <div class="flex flex-wrap items-center gap-gutter-xs">
    {#if openable}
      <button
        type="button"
        aria-label={`Abrir ${name}`}
        onclick={() => void run('open')}
        class="rounded-full border border-glass-specular/80 glass-tint [--glass-tint-o:75%]
          px-gutter-md py-gutter-xs font-label text-label-sm text-primary shadow-sm
          hover:bg-surface-container-high"
      >Abrir</button>
    {/if}
    <button
      type="button"
      aria-label={`Guardar ${name} como`}
      onclick={() => void run('save')}
      class="rounded-full border border-glass-specular/80 glass-tint [--glass-tint-o:75%]
        px-gutter-md py-gutter-xs font-label text-label-sm text-on-surface shadow-sm
        hover:bg-surface-container-high"
    >Guardar como</button>
  </div>
  {#if failed}
    <div class="flex items-center gap-gutter-sm">
      <span role="alert" class="font-body text-body-sm text-error">
        {failed === 'save' ? 'No se pudo guardar el documento' : 'No se pudo abrir el documento'}
      </span>
      <button
        type="button"
        onclick={() => void run(failed ?? 'open')}
        class="rounded-full border border-glass-specular/80 glass-tint
          px-gutter-sm py-0.5 font-label text-label-sm text-primary hover:bg-surface-container-high"
      >Reintentar</button>
    </div>
  {/if}
</div>
