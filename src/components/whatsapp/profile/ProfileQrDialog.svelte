<script lang="ts">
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
  class="glass-float m-auto w-full max-w-sm rounded-2xl p-0 text-on-surface backdrop:bg-scrim/60"
>
  {#if open}
    <div class="flex flex-col gap-gutter-md p-gutter-lg">
      <header class="flex items-center justify-between gap-gutter-md">
        <h2 id="profile-qr-title" class="font-headline text-headline-md">Mi código QR</h2>
        <button
          type="button"
          aria-label="Cerrar código QR"
          onclick={onclose}
          class="glass-button inline-flex h-9 w-9 items-center justify-center rounded-full text-on-surface"
        >
          <Icon name="close" class="h-5 w-5" />
        </button>
      </header>
      <p class="text-body-sm text-on-surface-variant">
        Comparte este código para que tus contactos te añadan en WhatsApp.
      </p>
      <div
        class="glass-field flex aspect-square w-full items-center justify-center rounded-xl p-gutter-md"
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
            <Icon name="qr_code" class="h-12 w-12" />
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
          class="glass-button inline-flex min-h-9 items-center rounded-full px-gutter-lg py-gutter-xs
            font-label text-label-lg text-on-surface disabled:opacity-50"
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
