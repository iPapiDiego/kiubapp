<script lang="ts">
  import { indicatorDialog } from '../../../scripts/presentation-layer';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    open: boolean;
    png: string | null;
    busy: boolean;
    feedback: string;
    error: string;
    onrevoke: () => void;
    onclose: () => void;
  }

  let { open, png, busy, feedback, error, onrevoke, onclose }: Props = $props();

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let previousFocus: HTMLElement | null = null;
  let wasOpen = false;

  $effect(() => {
    const dialog = dialogEl;
    if (!dialog) return;
    if (open && !dialog.open) {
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
  {@attach indicatorDialog}
  bind:this={dialogEl}
  aria-labelledby="profile-qr-title"
  aria-modal="true"
  oncancel={(event) => {
    event.preventDefault();
    onclose();
  }}
  onclick={(event) => {
    if (event.target === dialogEl) onclose();
  }}
  class="glass-float m-auto max-h-[calc(100dvh-2rem)] w-full max-w-sm overflow-y-auto rounded-2xl
    p-0 text-on-surface backdrop:bg-scrim/60"
>
  {#if open}
    <div class="flex flex-col gap-gutter-md p-gutter-lg">
      <header class="flex items-center justify-between gap-gutter-md">
        <h2 id="profile-qr-title" class="font-headline text-headline-md">Mi código QR</h2>
        <button
          type="button"
          aria-label="Cerrar código QR"
          onclick={onclose}
          class="glass-button inline-flex h-11 w-11 shrink-0 items-center justify-center
            rounded-full text-on-surface transition-colors duration-state-change"
        >
          <Icon name="close" class="h-5 w-5" />
        </button>
      </header>
      <p class="text-body-sm text-on-surface-variant">
        Comparte este código para que tus contactos te añadan en WhatsApp.
      </p>
      <div class="flex w-full justify-center">
        <div
          class="flex aspect-square w-full max-w-[266px] items-center justify-center rounded-xl
            border border-black/10 bg-white p-3 shadow-sm"
        >
          {#if png && !error}
            <img
              src={png}
              data-private
              width="240"
              height="240"
              alt="Código QR de contacto de WhatsApp"
              class="block aspect-square h-auto w-full max-w-60 bg-white object-contain
                [image-rendering:pixelated]"
            />
          {:else if busy && !png}
            <p class="px-gutter-sm text-center text-body-sm text-[#3f4940]">
              Generando código…
            </p>
          {:else}
            <span class="text-[#3f4940]" aria-hidden="true">
              <Icon name="qr_code" class="h-12 w-12" />
            </span>
          {/if}
        </div>
      </div>
      {#if error}
        <p role="alert" class="text-body-sm text-error">{error}</p>
      {/if}
      {#if feedback}
        <p role="status" aria-live="polite" class="text-body-sm text-primary">{feedback}</p>
      {/if}
      <div class="flex flex-wrap justify-end gap-gutter-sm">
        <button
          id="profile-qr-revoke"
          type="button"
          onclick={onrevoke}
          disabled={busy}
          class="glass-button inline-flex min-h-11 items-center rounded-full px-gutter-lg
            py-gutter-xs font-label text-label-lg text-on-surface transition-colors
            duration-state-change"
        >
          {busy ? 'Generando…' : 'Revocar y generar otro'}
        </button>
        <button
          type="button"
          onclick={onclose}
          class="inline-flex min-h-11 items-center rounded-full bg-primary px-gutter-lg
            py-gutter-xs font-label text-label-lg text-on-primary shadow-sm transition-opacity
            hover:opacity-95"
        >
          Cerrar
        </button>
      </div>
    </div>
  {/if}
</dialog>

<style>
  #profile-qr-revoke:disabled {
    opacity: 1;
    border-color: color-mix(in srgb, var(--color-outline) 55%, transparent) !important;
    background-color: var(--color-surface-container-high) !important;
    color: var(--color-on-surface-variant) !important;
    box-shadow: none;
  }
</style>
