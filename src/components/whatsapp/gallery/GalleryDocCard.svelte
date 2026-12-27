<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { fileExtension, formatFileSize } from '../../../scripts/media-format';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    message: Message;
    chatName: string;
    selectionMode?: boolean;
    selected?: boolean;
    onactivate: (message: Message) => void;
  }

  let {
    message,
    chatName,
    selectionMode = false,
    selected = false,
    onactivate,
  }: Props = $props();

  const fileName = $derived(message.media?.file_name || 'Documento');
  const extension = $derived(fileExtension(message));
  const size = $derived(formatFileSize(message.media?.size ?? 0));
  const label = $derived(
    selectionMode
      ? `${selected ? 'Quitar de la selección' : 'Seleccionar'} ${fileName}`
      : `Abrir ${fileName}`,
  );
</script>

<button
  type="button"
  data-private
  aria-label={label}
  aria-haspopup={selectionMode ? undefined : 'dialog'}
  aria-pressed={selectionMode ? selected : undefined}
  onclick={() => onactivate(message)}
  class="flex h-full w-full items-center justify-between gap-gutter-md rounded-2xl p-gutter-lg
    text-left transition-all duration-state-change focus-visible:outline-primary
    {selected ? 'glass-row-active outline-2 outline-primary' : 'glass-card'}"
>
  <span class="flex min-w-0 items-center gap-gutter-md">
    <span
      class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border
        border-glass-specular bg-secondary-container text-primary"
      aria-hidden="true"
    >
      <Icon name="description" class="h-5 w-5" />
    </span>
    <span class="flex min-w-0 flex-col">
      <span class="truncate font-title text-title-md text-on-surface">{fileName}</span>
      <span class="truncate text-body-sm text-on-surface-variant">
        {size ? `${size} · ` : ''}{chatName}
      </span>
    </span>
  </span>
  <span class="flex shrink-0 items-center gap-gutter-sm">
    {#if selectionMode}
      <span
        class="inline-flex h-5 w-5 items-center justify-center rounded-full border-2
          border-glass-specular shadow-sm
          {selected
            ? 'bg-primary text-on-primary'
            : 'glass-tint [--glass-tint-o:85%] text-transparent'}"
        aria-hidden="true"
      >
        <Icon name="check" class="h-3.5 w-3.5" />
      </span>
    {/if}
    <span class="text-mono-sm tabular-nums text-on-surface-variant">{extension}</span>
  </span>
</button>
