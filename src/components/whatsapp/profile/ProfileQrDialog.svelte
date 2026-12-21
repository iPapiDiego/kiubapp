<script lang="ts">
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

  const ICON = {
    close: 'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 '
      + '17.59 19 19 17.59 13.41 12z',
    qr: 'M3 11h8V3H3v8zm2-6h4v4H5V5zM3 21h8v-8H3v8zm2-6h4v4H5v-4zm8-12v8h8V3h-8zm6 6h-4V5h4v4z'
      + 'm-6 6h2v2h-2v-2zm2 2h2v2h-2v-2zm2-2h2v2h-2v-2zm0 4h2v-2h-2v2zm2-2h2v2h-2v-2z',
  };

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
  class="m-auto w-full max-w-sm rounded-2xl border border-glass-specular/90 bg-surface-container-lowest
    p-0 text-on-surface shadow-2xl backdrop:bg-scrim/60"
>
  {#if open}
    <div class="flex flex-col gap-gutter-md p-gutter-lg">
      <header class="flex items-center justify-between gap-gutter-md">
        <h2 id="profile-qr-title" class="font-headline text-headline-md">Mi código QR</h2>
        <button
          type="button"
          aria-label="Cerrar código QR"
          onclick={onclose}
          class="inline-flex h-9 w-9 items-center justify-center rounded-full border
            border-outline-variant text-on-surface hover:bg-surface-container-high"
        >
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.close} />
          </svg>
        </button>
      </header>
      <p class="text-body-sm text-on-surface-variant">
        Comparte este código para que tus contactos te añadan en WhatsApp.
      </p>
      <div
        class="flex aspect-square w-full items-center justify-center rounded-xl border
          border-glass-specular/85 bg-surface-container-low p-gutter-md"
      >
        {#if error}
          <p role="alert" class="px-gutter-md text-center text-body-sm text-error">{error}</p>
        {:else if busy && !png}
          <p class="text-center text-body-sm text-on-surface-variant">Generando código…</p>
        {:else if png}
          <img
            src={png}
            width="256"
            height="256"
            alt="Código QR de contacto de WhatsApp"
            class="h-full w-full rounded-lg bg-white object-contain"
          />
        {:else}
          <span class="text-primary" aria-hidden="true">
            <svg class="h-12 w-12" viewBox="0 0 24 24" fill="currentColor">
              <path d={ICON.qr} />
            </svg>
          </span>
        {/if}
      </div>
      {#if feedback}
        <p role="status" aria-live="polite" class="text-body-sm text-primary">{feedback}</p>
      {/if}
      <div class="flex flex-wrap justify-end gap-gutter-sm">
        <button
          type="button"
          onclick={onrevoke}
          disabled={busy}
          class="inline-flex min-h-9 items-center rounded-full border border-outline
            px-gutter-lg py-gutter-xs font-label text-label-lg text-on-surface
            hover:bg-surface-container-high disabled:opacity-50"
        >
          {busy ? 'Generando…' : 'Revocar y generar otro'}
        </button>
        <button
          type="button"
          onclick={onclose}
          class="inline-flex min-h-9 items-center rounded-full bg-primary px-gutter-lg
            py-gutter-xs font-label text-label-lg text-on-primary shadow-sm hover:opacity-95"
        >
          Cerrar
        </button>
      </div>
    </div>
  {/if}
</dialog>
