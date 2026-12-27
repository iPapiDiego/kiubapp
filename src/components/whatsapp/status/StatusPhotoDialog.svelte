<script lang="ts">
  import { indicatorDialog } from '../../../scripts/presentation-layer';
  import { onMount, tick } from 'svelte';
  import type { StatusPhotoPreview } from '../../../types/rich';
  import { attachmentErrorCode } from '../../../lib/attachment-error';
  import {
    waStatusPhotoClear, waStatusPhotoPick, waStatusPostPhoto,
  } from '../../../lib/tauri/rich';
  import { photoErrorMessage } from '../../../scripts/rich-send';
  import {
    blocksFormEnter, retryClientIds, watchAccountLock,
  } from '../../../scripts/rich-window';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    onclose: () => void;
    onpublished?: () => void;
    onfailed?: (message: string) => void;
  }
  let { onclose, onpublished, onfailed }: Props = $props();

  const ids = retryClientIds();

  const BUTTON = 'inline-flex min-h-9 items-center rounded-full px-gutter-lg py-gutter-xs font-label '
    + 'text-label-lg transition-colors duration-state-change focus-visible:outline-2 '
    + 'focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50';

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let pickEl = $state<HTMLButtonElement | null>(null);
  let preview = $state<StatusPhotoPreview | null>(null);
  let caption = $state('');
  let picking = $state(false);
  let busy = $state(false);
  let error = $state('');
  let feedback = $state('');
  let closed = false;
  let aborted = false;
  let alive = true;
  let attemptKey: string | null = null;
  let previousFocus: HTMLElement | null = null;

  const length = $derived(Array.from(caption).length);
  const canPublish = $derived(preview !== null && !busy && !picking && length <= 700);

  function photoError(caught: unknown): string {
    return photoErrorMessage(caught);
  }

  async function discardCopy(): Promise<void> {
    if (!preview) return;
    preview = null;
    try {
      await waStatusPhotoClear();
    } catch {
      // Rust también purga la copia al bloquear o cambiar de cuenta.
    }
  }

  async function close(): Promise<void> {
    if (closed) return;
    closed = true;
    // Mientras se publica no se toca la copia: el envío sigue y la ventana solo se cierra.
    if (!busy) {
      if (attemptKey) {
        ids.forget(attemptKey);
        attemptKey = null;
      }
      await discardCopy();
    }
    if (dialogEl?.open) dialogEl.close();
    onclose();
  }

  function abort(): void {
    aborted = true;
    if (closed) return;
    closed = true;
    if (!busy) {
      if (attemptKey) {
        ids.forget(attemptKey);
        attemptKey = null;
      }
      void discardCopy();
    }
    if (dialogEl?.open) dialogEl.close();
    onclose();
  }

  async function pick(): Promise<void> {
    if (picking || busy) return;
    picking = true;
    error = '';
    feedback = '';
    try {
      const picked = await waStatusPhotoPick();
      if (!alive || closed) {
        if (picked) void waStatusPhotoClear().catch(() => {});
        return;
      }
      if (picked) preview = picked;
    } catch (caught) {
      if (alive && !closed) error = photoError(caught);
    } finally {
      if (alive) picking = false;
    }
  }

  async function publish(): Promise<void> {
    const current = preview;
    if (!current || !canPublish) return;
    const text = caption.trim();
    const key = JSON.stringify(['status_photo', current.token, text]);
    attemptKey = key;
    const clientId = ids.clientFor(key);
    busy = true;
    error = '';
    feedback = '';
    try {
      const result = await waStatusPostPhoto({
        token: current.token,
        caption: text === '' ? null : text,
        clientId,
      });
      if (aborted) return;
      if (result === null) {
        // La confirmación nativa se canceló: todavía no se ha publicado nada.
        ids.forget(key);
        attemptKey = null;
        if (alive) {
          preview = null;
          feedback = 'Publicación cancelada.';
        }
        return;
      }
      ids.markSent(key, clientId);
      attemptKey = null;
      if (alive) {
        preview = null;
        caption = '';
        busy = false;
      }
      onpublished?.();
      if (!closed) await close();
    } catch (caught) {
      if (aborted) return;
      const code = attachmentErrorCode(caught);
      const message = photoError(caught);
      if (alive && !closed) {
        if (code === 'media_unsupported_format' || code === 'media_too_large') {
          preview = null;
          ids.forget(key);
          attemptKey = null;
        } else {
          ids.markFailed(key, clientId);
        }
        error = message;
      }
      if (!alive || closed) {
        preview = null;
        void waStatusPhotoClear().catch(() => {});
        ids.forget(key);
        attemptKey = null;
      }
      onfailed?.(message);
    } finally {
      if (alive) busy = false;
      if (aborted) {
        preview = null;
        void waStatusPhotoClear().catch(() => {});
      }
    }
  }

  function onFormKeydown(event: KeyboardEvent): void {
    if (blocksFormEnter(event)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  onMount(() => {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogEl?.showModal();
    void tick().then(() => pickEl?.focus());
    const stopWatch = watchAccountLock(abort);
    return () => {
      alive = false;
      stopWatch();
      if (!busy) {
        if (attemptKey) {
          ids.forget(attemptKey);
          attemptKey = null;
        }
        if (preview) void waStatusPhotoClear().catch(() => {});
        preview = null;
      }
      if (dialogEl?.open) dialogEl.close();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  });
</script>

<dialog
  {@attach indicatorDialog}
  bind:this={dialogEl}
  aria-labelledby="status-photo-title"
  aria-modal="true"
  oncancel={(event) => { event.preventDefault(); void close(); }}
  onclick={(event) => { if (event.target === dialogEl) void close(); }}
  class="glass-menu m-auto w-full max-w-md flex-col gap-gutter-md rounded-2xl p-gutter-lg text-on-surface shadow-2xl backdrop:bg-scrim/60"
>
  <form class="flex min-h-0 flex-col gap-gutter-md" onsubmit={(event) => { event.preventDefault(); void publish(); }} onkeydown={onFormKeydown}>
    <header class="flex items-center justify-between gap-gutter-md">
      <h2 id="status-photo-title" class="font-label text-headline-sm text-on-surface">Estado con foto</h2>
      <button
        type="button"
        aria-label={busy ? 'Cerrar' : 'Cerrar estado con foto'}
        onclick={() => void close()}
        class="glass-button inline-flex h-9 w-9 items-center justify-center rounded-full text-on-surface focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icon name="close" class="h-5 w-5" />
      </button>
    </header>

    {#if preview}
      <div data-private class="flex items-center justify-center overflow-hidden rounded-xl border border-glass-specular/70 bg-scrim/40">
        <img src={preview.url} alt="Vista previa del estado" class="max-h-56 w-full object-contain" />
      </div>
      <button
        type="button"
        disabled={picking || busy}
        onclick={() => void pick()}
        class="{BUTTON} w-fit border border-glass-specular/80 text-primary hover:bg-surface-container-high/70"
      >
        {picking ? 'Eligiendo…' : 'Cambiar foto'}
      </button>
    {:else}
      <button
        bind:this={pickEl}
        type="button"
        disabled={picking || busy}
        onclick={() => void pick()}
        class="flex min-h-36 flex-col items-center justify-center gap-gutter-xs rounded-xl border border-dashed border-glass-specular/80 p-gutter-lg text-on-surface-variant hover:bg-surface-container-high/60 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-60"
      >
        <Icon name="add_a_photo" class="h-7 w-7 text-primary" />
        <span class="font-label text-label-md text-on-surface">{picking ? 'Eligiendo…' : 'Elegir foto'}</span>
        <span class="font-body text-body-sm text-on-surface-variant">JPEG o PNG</span>
      </button>
    {/if}

    <label class="flex flex-col gap-gutter-xs">
      <span class="font-label text-label-sm text-on-surface-variant">Texto (opcional)</span>
      <textarea
        bind:value={caption}
        rows="2"
        maxlength="700"
        disabled={busy}
        placeholder="Texto (opcional)"
        class="glass-field w-full resize-none rounded-xl px-gutter-md py-gutter-sm font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-primary"
      ></textarea>
      <span class="self-end font-body text-body-sm tabular-nums text-on-surface-variant">{length}/700</span>
    </label>

    <p class="font-body text-body-sm text-on-surface-variant">
      Al publicar, la app te pedirá confirmación y te dirá quién lo verá según la privacidad de tu cuenta.
    </p>

    {#if busy}
      <p role="status" aria-live="polite" class="font-body text-body-sm text-on-surface-variant">Se está enviando; puedes cerrar esta ventana</p>
    {/if}
    {#if error}
      <p role="alert" class="font-body text-body-sm text-error">{error}</p>
    {:else if feedback}
      <p role="status" aria-live="polite" class="font-body text-body-sm text-primary">{feedback}</p>
    {/if}

    <div class="flex justify-end gap-gutter-sm">
      <button type="button" onclick={() => void close()} class="{BUTTON} text-on-surface hover:bg-surface-container-high">
        {busy ? 'Cerrar' : 'Cancelar'}
      </button>
      <button
        type="submit"
        disabled={!canPublish}
        class="{BUTTON} bg-primary text-on-primary shadow-sm hover:opacity-95"
      >
        {busy ? 'Publicando…' : 'Publicar'}
      </button>
    </div>
  </form>
</dialog>
