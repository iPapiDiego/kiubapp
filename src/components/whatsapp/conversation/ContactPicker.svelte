<script lang="ts">
  import { indicatorDialog } from '../../../scripts/presentation-layer';
  import { onMount, tick } from 'svelte';
  import type { Message } from '../../../types/wa';
  import type { ContactPreview, ContactsPreviewResult } from '../../../types/rich';
  import { waContactsPreview } from '../../../lib/tauri/rich';
  import { findContactCandidates, toggleContact, type ContactCandidate } from '../../../scripts/rich-contacts';
  import { richErrorMessage, sendContacts } from '../../../scripts/rich-send';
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
    /** Inyectables para pruebas; en la app usan los wrappers reales. */
    searchContacts?: (query: string) => Promise<ContactCandidate[]>;
    previewContacts?: (jids: string[]) => Promise<ContactsPreviewResult>;
  }
  let {
    chatJid,
    replyTo,
    onclose,
    onsent,
    onerror,
    searchContacts,
    previewContacts,
  }: Props = $props();

  const BUTTON = 'inline-flex min-h-9 items-center rounded-full px-gutter-lg py-gutter-xs font-label '
    + 'text-label-lg transition-colors duration-state-change focus-visible:outline-2 '
    + 'focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50';

  const guard = createAttemptGuard();
  const ids = retryClientIds();
  let dialogEl = $state<HTMLDialogElement | null>(null);
  let searchEl = $state<HTMLInputElement | null>(null);
  let query = $state('');
  let candidates = $state.raw<ContactCandidate[]>([]);
  let selected = $state.raw<ContactCandidate[]>([]);
  let previews = $state.raw<Record<string, ContactPreview>>({});
  let searching = $state(false);
  let previewLoading = $state(false);
  let limitError = $state('');
  let previewError = $state('');
  let error = $state('');
  let sending = $state(false);
  let openedJid = chatJid;
  let closed = false;
  let previousFocus: HTMLElement | null = null;
  let searchSeq = 0;
  let previewSeq = 0;

  const canSend = $derived(
    selected.length >= 1 && selected.length <= 10 && !sending && !previewLoading
      && selected.every((item) => Boolean(previews[item.jid]?.phone)),
  );
  const blockedByNumber = $derived(
    !previewLoading && selected.some((item) => !previews[item.jid]?.phone),
  );

  function close(): void {
    if (closed) return;
    closed = true;
    if (!sending) guard.cancel();
    searchSeq += 1;
    previewSeq += 1;
    if (dialogEl?.open) dialogEl.close();
    onclose();
  }

  function abort(): void {
    guard.cancel();
    close();
  }

  async function runSearch(value: string): Promise<void> {
    const seq = ++searchSeq;
    searching = true;
    const found = searchContacts
      ? await searchContacts(value).catch(() => [])
      : await findContactCandidates(value);
    if (seq !== searchSeq) return;
    const seen = new Set<string>();
    const list: ContactCandidate[] = [];
    for (const item of found) {
      const name = (item.name ?? '').trim();
      if (!name || seen.has(item.jid)) continue;
      seen.add(item.jid);
      list.push({ jid: item.jid, name });
    }
    candidates = list;
    searching = false;
  }

  async function refreshPreview(list: readonly ContactCandidate[]): Promise<void> {
    const seq = ++previewSeq;
    if (list.length === 0) {
      previews = {};
      previewLoading = false;
      previewError = '';
      return;
    }
    previewLoading = true;
    previewError = '';
    try {
      const jids = list.map((item) => item.jid);
      const result = previewContacts
        ? await previewContacts(jids)
        : await waContactsPreview(jids);
      if (seq !== previewSeq) return;
      const map: Record<string, ContactPreview> = {};
      for (const item of result.contacts) map[item.jid] = item;
      previews = map;
      const missing = jids.some((jid) => !(jid in map));
      if (missing) previewError = 'No se pudo comprobar qué números se comparten.';
    } catch {
      if (seq !== previewSeq) return;
      previews = {};
      previewError = 'No se pudo comprobar qué números se comparten.';
    } finally {
      if (seq === previewSeq) previewLoading = false;
    }
  }

  function toggle(candidate: ContactCandidate): void {
    const result = toggleContact(selected.map((item) => item.jid), candidate.jid);
    if (result.limited) {
      limitError = 'Máximo 10 contactos.';
      return;
    }
    limitError = '';
    error = '';
    selected = result.selected.includes(candidate.jid)
      ? [...selected, candidate]
      : selected.filter((item) => item.jid !== candidate.jid);
    void refreshPreview(selected);
  }

  function remove(jid: string): void {
    if (sending) return;
    limitError = '';
    error = '';
    selected = selected.filter((item) => item.jid !== jid);
    void refreshPreview(selected);
  }

  function onFormKeydown(event: KeyboardEvent): void {
    if (blocksFormEnter(event)) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  async function submit(): Promise<void> {
    if (!canSend) return;
    const token = guard.start();
    const jid = chatJid;
    const reply = replyTo ?? null;
    const jids = selected.map((item) => item.jid);
    const key = JSON.stringify(['contacts', jid, reply, jids]);
    const clientId = ids.clientFor(key);
    sending = true;
    error = '';
    try {
      const sent = await sendContacts(jid, clientId, { jids, reply_to: reply });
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
    void tick().then(() => searchEl?.focus());
    void runSearch('');
    const stopWatch = watchAccountLock(abort);
    return () => {
      if (!sending) guard.cancel();
      searchSeq += 1;
      previewSeq += 1;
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
  aria-labelledby="contact-picker-title"
  aria-modal="true"
  oncancel={(event) => { event.preventDefault(); close(); }}
  onclick={(event) => { if (event.target === dialogEl) close(); }}
  class="glass-menu m-auto w-full max-w-md flex-col gap-gutter-sm rounded-2xl p-gutter-lg text-on-surface shadow-2xl backdrop:bg-scrim/60"
>
  <form class="flex min-h-0 flex-col gap-gutter-sm" onsubmit={(event) => { event.preventDefault(); void submit(); }} onkeydown={onFormKeydown}>
    <header class="flex items-center justify-between gap-gutter-md">
      <h2 id="contact-picker-title" class="font-label text-headline-sm text-on-surface">Enviar contactos</h2>
      <button
        type="button"
        aria-label={sending ? 'Cerrar' : 'Cerrar contactos'}
        onclick={close}
        class="glass-button inline-flex h-9 w-9 items-center justify-center rounded-full text-on-surface focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icon name="close" class="h-5 w-5" />
      </button>
    </header>

    <label class="flex flex-col gap-gutter-xs">
      <span class="sr-only">Buscar contacto</span>
      <input
        bind:this={searchEl}
        bind:value={query}
        oninput={() => void runSearch(query)}
        type="search"
        placeholder="Buscar contacto"
        autocomplete="off"
        disabled={sending}
        class="glass-field min-h-10 rounded-full px-gutter-md font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-primary"
      />
    </label>

    <div data-private class="scrollbar-overlay flex max-h-44 min-h-16 flex-col gap-0.5 overflow-y-auto" role="listbox" aria-label="Contactos" aria-multiselectable="true">
      {#each candidates as candidate (candidate.jid)}
        {@const checked = selected.some((item) => item.jid === candidate.jid)}
        <button
          type="button"
          role="option"
          aria-selected={checked}
          disabled={sending}
          onclick={() => toggle(candidate)}
          class="flex min-h-10 w-full shrink-0 items-center gap-gutter-sm rounded-lg px-gutter-sm text-left transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary {checked
            ? 'bg-secondary-container text-on-secondary-container'
            : 'text-on-surface hover:bg-surface-container-high/70'}"
        >
          <span class="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded border border-outline {checked ? 'bg-primary text-on-primary' : ''}" aria-hidden="true">
            {#if checked}<Icon name="check" class="h-3.5 w-3.5" />{/if}
          </span>
          <span class="min-w-0 flex-1 truncate font-title text-title-md">{candidate.name}</span>
        </button>
      {:else}
        <p class="px-gutter-sm py-gutter-sm font-body text-body-sm text-on-surface-variant">
          {searching ? 'Buscando…' : 'No hay contactos para mostrar.'}
        </p>
      {/each}
    </div>

    {#if selected.length > 0}
      <section data-private class="flex max-h-40 flex-col gap-gutter-xs overflow-y-auto rounded-xl border border-glass-specular/70 p-gutter-sm" aria-label="Contactos elegidos">
        {#each selected as item (item.jid)}
          {@const preview = previews[item.jid]}
          <div class="flex items-center gap-gutter-sm">
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="truncate font-label text-label-md text-on-surface">{item.name}</span>
              {#if previewLoading}
                <span class="font-body text-body-sm text-on-surface-variant">Comprobando…</span>
              {:else if preview?.phone}
                <span class="font-body text-body-sm tabular-nums text-on-surface-variant">Se compartirá: {preview.phone}</span>
              {:else}
                <span class="font-body text-body-sm text-error">Sin número para compartir</span>
              {/if}
            </span>
            <button
              type="button"
              aria-label={`Quitar ${item.name}`}
              disabled={sending}
              onclick={() => remove(item.jid)}
              class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
            >
              <Icon name="close" class="h-4 w-4" />
            </button>
          </div>
        {/each}
      </section>
    {/if}

    {#if limitError}
      <p role="alert" class="font-body text-body-sm text-error">{limitError}</p>
    {/if}
    {#if previewError}
      <p role="alert" class="font-body text-body-sm text-error">{previewError}</p>
    {/if}
    {#if blockedByNumber && !previewError}
      <p class="font-body text-body-sm text-on-surface-variant">
        Quita los contactos sin número para poder enviar.
      </p>
    {/if}
    {#if sending}
      <p role="status" aria-live="polite" class="font-body text-body-sm text-on-surface-variant">Se está enviando; puedes cerrar esta ventana</p>
    {/if}
    {#if error}
      <p role="alert" class="font-body text-body-sm text-error">{error}</p>
    {/if}

    <div class="flex items-center justify-between gap-gutter-sm">
      <span class="font-body text-body-sm tabular-nums text-on-surface-variant">{selected.length} de 10</span>
      <span class="flex gap-gutter-sm">
        <button type="button" onclick={close} class="{BUTTON} text-on-surface hover:bg-surface-container-high">
          {sending ? 'Cerrar' : 'Cancelar'}
        </button>
        <button
          type="submit"
          disabled={!canSend}
          class="{BUTTON} bg-primary text-on-primary shadow-sm hover:opacity-95"
        >
          {sending ? 'Enviando…' : 'Enviar contactos'}
        </button>
      </span>
    </div>
  </form>
</dialog>
