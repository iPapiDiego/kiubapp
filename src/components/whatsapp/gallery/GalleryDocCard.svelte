<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { fileExtension, formatFileSize } from '../../../scripts/media-format';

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

  const ICON = {
    doc: 'M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 '
      + '16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z',
    check: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  };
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
  aria-label={label}
  aria-haspopup={selectionMode ? undefined : 'dialog'}
  aria-pressed={selectionMode ? selected : undefined}
  onclick={() => onactivate(message)}
  class="flex h-full w-full items-center justify-between gap-gutter-md rounded-2xl border
    bg-surface-container-lowest/65 p-gutter-lg text-left shadow-sm backdrop-blur-xl
    transition-all duration-state-change focus-visible:outline-primary
    {selected
      ? 'border-primary ring-2 ring-primary'
      : 'border-glass-specular/90 hover:border-glass-specular'}"
>
  <span class="flex min-w-0 items-center gap-gutter-md">
    <span
      class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border
        border-glass-specular bg-secondary-container text-primary"
      aria-hidden="true"
    >
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
        <path d={ICON.doc} />
      </svg>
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
            : 'bg-surface-container-lowest/85 text-transparent'}"
        aria-hidden="true"
      >
        <svg class="h-3.5 w-3.5" viewBox="0 0 24 24" fill="currentColor">
          <path d={ICON.check} />
        </svg>
      </span>
    {/if}
    <span class="font-mono text-mono-sm tabular-nums text-on-surface-variant">{extension}</span>
  </span>
</button>
