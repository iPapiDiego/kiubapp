<script lang="ts">
  import { indicatorDialog } from '../../../scripts/presentation-layer';
  import { onMount, tick } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { formatCoordinates, parseLocation } from '../../../scripts/location-parse';
  import { richErrorMessage, sendLocation } from '../../../scripts/rich-send';
  import { clipChars } from '../../../scripts/rich-message';
  import {
    blocksFormEnter, createAttemptGuard, isConfirmedMessageStatus, retryClientIds, watchAccountLock,
  } from '../../../scripts/rich-window';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    chatJid: string;
    replyTo?: string | null;
    onclose: () => void;
    onsent?: (message: Message) => void;
    onerror?: (message: string) => void;
  }
  let { chatJid, replyTo, onclose, onsent, onerror }: Props = $props();

  const BUTTON = 'inline-flex min-h-9 items-center rounded-full px-gutter-lg py-gutter-xs font-label '
    + 'text-label-lg transition-colors duration-state-change focus-visible:outline-2 '
    + 'focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50';

  const REASON_TEXT = {
    short_link: 'Los enlaces cortos no se pueden leer sin conectarse a internet. Ábrelo y copia las coordenadas.',
    out_of_range: 'Esas coordenadas no existen.',
    not_found: 'No encuentro coordenadas en ese texto.',
  } as const;

  const guard = createAttemptGuard();
  const ids = retryClientIds();
  let dialogEl = $state<HTMLDialogElement | null>(null);
  let textEl = $state<HTMLTextAreaElement | null>(null);
  let text = $state('');
  let name = $state('');
  let nameTouched = false;
  let sending = $state(false);
  let error = $state('');
  let openedJid = chatJid;
  let closed = false;
  let previousFocus: HTMLElement | null = null;

  const parsed = $derived(parseLocation(text));
  const hasText = $derived(text.trim().length > 0);
  const coordinates = $derived(parsed.ok ? formatCoordinates(parsed.latitude, parsed.longitude) : '');
  const reason = $derived(parsed.ok || !hasText ? '' : REASON_TEXT[parsed.reason]);

  function close(): void {
    if (closed) return;
    closed = true;
    if (!sending) guard.cancel();
    if (dialogEl?.open) dialogEl.close();
    onclose();
  }

  function abort(): void {
    guard.cancel();
    close();
  }

  function onTextInput(value: string): void {
    text = value;
    error = '';
    const result = parseLocation(value);
    if (result.ok && result.name && !nameTouched) name = result.name;
  }

  function onNameInput(value: string): void {
    nameTouched = true;
    name = value;
  }

  function onFormKeydown(event: KeyboardEvent): void {
    if (blocksFormEnter(event)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  async function submit(): Promise<void> {
    if (sending) return;
    const result = parseLocation(text);
    if (!result.ok) return;
    const token = guard.start();
    const jid = chatJid;
    const reply = replyTo ?? null;
    const trimmedName = clipChars(name, 100);
    const key = JSON.stringify([
      'location', jid, reply, result.latitude, result.longitude, trimmedName,
    ]);
    const clientId = ids.clientFor(key);
    sending = true;
    error = '';
    try {
      const sent = await sendLocation(jid, clientId, {
        latitude: result.latitude,
        longitude: result.longitude,
        name: trimmedName || null,
        reply_to: reply,
      });
      if (!guard.active(token)) return;
      if (!sent) {
        sending = false;
        return;
      }
      if (sent.status === 'failed') {
        ids.markFailed(key, clientId, sent);
        sending = false;
        const message = richErrorMessage(new Error('failed'));
        error = message;
        onerror?.(message);
        return;
      }
      if (!isConfirmedMessageStatus(sent.status)) {
        ids.forget(key);
        sending = false;
        const message = richErrorMessage(new Error('unconfirmed'));
        error = message;
        onerror?.(message);
        return;
      }
      ids.markSent(key, clientId);
      sending = false;
      onsent?.(sent);
      close();
    } catch (caught) {
      if (!guard.active(token)) return;
      ids.markFailed(key, clientId);
      sending = false;
      const message = richErrorMessage(caught);
      error = message;
      onerror?.(message);
    }
  }

  onMount(() => {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogEl?.showModal();
    void tick().then(() => textEl?.focus());
    const stopWatch = watchAccountLock(abort);
    return () => {
      if (!sending) guard.cancel();
      stopWatch();
      if (dialogEl?.open) dialogEl.close();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  });

  $effect(() => {
    if (chatJid !== openedJid) {
      openedJid = chatJid;
      close();
    }
  });
</script>

<dialog
  {@attach indicatorDialog}
  bind:this={dialogEl}
  aria-labelledby="location-dialog-title"
  aria-modal="true"
  oncancel={(event) => { event.preventDefault(); close(); }}
  onclick={(event) => { if (event.target === dialogEl) close(); }}
  class="glass-menu m-auto w-full max-w-md flex-col gap-gutter-md rounded-2xl p-gutter-lg text-on-surface shadow-2xl backdrop:bg-scrim/60"
>
  <form class="flex min-h-0 flex-col gap-gutter-md" onsubmit={(event) => { event.preventDefault(); void submit(); }} onkeydown={onFormKeydown}>
    <header class="flex items-center justify-between gap-gutter-md">
      <h2 id="location-dialog-title" class="font-label text-headline-sm text-on-surface">Ubicación</h2>
      <button
        type="button"
        aria-label={sending ? 'Cerrar' : 'Cerrar ubicación'}
        onclick={close}
        class="glass-button inline-flex h-9 w-9 items-center justify-center rounded-full text-on-surface focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icon name="close" class="h-5 w-5" />
      </button>
    </header>

    <label class="flex flex-col gap-gutter-xs">
      <span class="font-label text-label-sm text-on-surface-variant">Pega un enlace de mapas o coordenadas</span>
      <textarea
        bind:this={textEl}
        value={text}
        oninput={(event) => onTextInput(event.currentTarget.value)}
        rows="2"
        maxlength="2048"
        spellcheck="false"
        autocomplete="off"
        disabled={sending}
        placeholder="https://www.google.com/maps/… o 19.4326, -99.1332"
        class="glass-field w-full resize-none rounded-lg px-gutter-md py-gutter-sm font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-primary"
      ></textarea>
    </label>

    {#if hasText && !parsed.ok}
      <p role="alert" class="font-body text-body-sm text-error">{reason}</p>
    {:else if parsed.ok}
      <div data-private class="flex items-center gap-gutter-sm rounded-xl border border-glass-specular/70 p-gutter-sm">
        <span class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary" aria-hidden="true">
          <Icon name="location_on" class="h-5 w-5" />
        </span>
        <span class="flex min-w-0 flex-col">
          {#if parsed.name}<span dir="auto" class="truncate font-label text-label-md text-on-surface">{parsed.name}</span>{/if}
          <span dir="ltr" class="font-body text-body-sm tabular-nums text-on-surface-variant">{coordinates}</span>
        </span>
      </div>
    {/if}

    <label class="flex flex-col gap-gutter-xs">
      <span class="font-label text-label-sm text-on-surface-variant">Nombre (opcional)</span>
      <input
        value={name}
        oninput={(event) => onNameInput(event.currentTarget.value)}
        type="text"
        maxlength="100"
        autocomplete="off"
        disabled={sending}
        placeholder="Nombre (opcional)"
        class="glass-field min-h-10 rounded-lg px-gutter-md font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-primary"
      />
    </label>

    {#if sending}
      <p role="status" aria-live="polite" class="font-body text-body-sm text-on-surface-variant">Se está enviando; puedes cerrar esta ventana</p>
    {/if}
    {#if error}
      <p role="alert" class="font-body text-body-sm text-error">{error}</p>
    {/if}

    <div class="flex justify-end gap-gutter-sm">
      <button type="button" onclick={close} class="{BUTTON} text-on-surface hover:bg-surface-container-high">
        {sending ? 'Cerrar' : 'Cancelar'}
      </button>
      <button
        type="submit"
        disabled={!parsed.ok || sending}
        class="{BUTTON} bg-primary text-on-primary shadow-sm hover:opacity-95"
      >
        {sending ? 'Enviando…' : 'Enviar ubicación'}
      </button>
    </div>
  </form>
</dialog>
