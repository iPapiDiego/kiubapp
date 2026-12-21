<script lang="ts">
  import {
    STATUS_COLORS,
    statusPostError,
  } from '../../../scripts/status-logic';

  interface Props {
    open: boolean;
    busy: boolean;
    error: string;
    feedback: string;
    onpost: (text: string, background: string) => void;
    onclose: () => void;
  }

  let { open, busy, error, feedback, onpost, onclose }: Props = $props();

  const COLOR_NAMES = ['Verde bosque', 'Verde WhatsApp', 'Verde salvia', 'Terracota', 'Pino', 'Granate'];
  const ICON = {
    close: 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 '
      + '17.59 19 19 17.59 13.41 12z',
  };

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let previousFocus: HTMLElement | null = null;
  let text = $state('');
  let color = $state<string>(STATUS_COLORS[0]);
  let wasOpen = false;

  const length = $derived(Array.from(text).length);
  const validation = $derived(statusPostError(text));
  const canPost = $derived(!busy && validation === '');

  $effect(() => {
    const dialog = dialogEl;
    if (!dialog) return;
    if (open && !dialog.open) {
      text = '';
      color = STATUS_COLORS[0];
      previousFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      wasOpen = true;
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
      const target = previousFocus;
      previousFocus = null;
      if (wasOpen) queueMicrotask(() => target?.focus());
    }
  });
</script>

<dialog
  bind:this={dialogEl}
  aria-labelledby="status-composer-title"
  aria-modal="true"
  oncancel={(event) => {
    event.preventDefault();
    onclose();
  }}
  onclick={(event) => {
    if (event.target === dialogEl) onclose();
  }}
  class="m-auto w-full max-w-md rounded-2xl border border-glass-specular/90
    bg-surface-container-lowest p-0 text-on-surface shadow-2xl backdrop:bg-scrim/60"
>
  {#if open}
    <form
      class="flex flex-col gap-gutter-md p-gutter-lg"
      onsubmit={(event) => {
        event.preventDefault();
        if (canPost) onpost(text, color);
      }}
    >
      <header class="flex items-center justify-between gap-gutter-md">
        <h2 id="status-composer-title" class="font-headline text-headline-md">Nuevo estado</h2>
        <button
          type="button"
          aria-label="Cerrar compositor de estado"
          onclick={onclose}
          class="inline-flex h-9 w-9 items-center justify-center rounded-full border
            border-outline-variant text-on-surface hover:bg-surface-container-high"
        >
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.close} />
          </svg>
        </button>
      </header>

      <div
        class="flex min-h-36 items-center justify-center rounded-xl border border-glass-specular p-gutter-lg
          text-center"
        style={`background-color: ${color};`}
      >
        <p class="break-words font-title text-title-lg text-white">
          {text.trim() || 'Vista previa de tu estado'}
        </p>
      </div>

      <label for="status-composer-text" class="sr-only">Texto del estado</label>
      <textarea
        id="status-composer-text"
        rows="3"
        maxlength="700"
        placeholder="¿Qué estás pensando?"
        bind:value={text}
        class="w-full resize-none rounded-xl border border-outline bg-surface-container-low
          px-gutter-md py-gutter-sm text-body-md text-on-surface"
      ></textarea>
      <div class="flex items-center justify-between gap-gutter-sm">
        <div class="flex items-center gap-gutter-xs" role="group" aria-label="Color del estado">
          {#each STATUS_COLORS as swatch, index (swatch)}
            <button
              type="button"
              aria-label={COLOR_NAMES[index] ?? `Color ${index + 1}`}
              aria-pressed={color === swatch}
              onclick={() => {
                color = swatch;
              }}
              class="h-8 w-8 rounded-full border-2 shadow-sm transition-transform
                duration-state-change {color === swatch
                  ? 'border-primary ring-2 ring-primary/40'
                  : 'border-glass-specular'}"
              style={`background-color: ${swatch};`}
            ></button>
          {/each}
        </div>
        <span class="font-mono text-mono-sm tabular-nums text-on-surface-variant">{length}/700</span>
      </div>

      {#if error}
        <p role="alert" class="text-body-sm text-error">{error}</p>
      {:else if feedback}
        <p role="status" aria-live="polite" class="text-body-sm text-primary">{feedback}</p>
      {:else if validation && length > 0}
        <p class="text-body-sm text-error">{validation}</p>
      {/if}

      <div class="flex justify-end gap-gutter-sm">
        <button
          type="button"
          onclick={onclose}
          class="inline-flex min-h-9 items-center rounded-full border border-outline px-gutter-lg
            py-gutter-xs font-label text-label-lg text-on-surface hover:bg-surface-container-high"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={!canPost}
          class="inline-flex min-h-9 items-center rounded-full bg-primary px-gutter-lg
            py-gutter-xs font-label text-label-lg text-on-primary shadow-sm hover:opacity-95
            disabled:opacity-50"
        >
          {busy ? 'Publicando…' : 'Publicar estado'}
        </button>
      </div>
    </form>
  {/if}
</dialog>
