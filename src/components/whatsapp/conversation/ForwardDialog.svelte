<script lang="ts">
  import { indicatorDialog } from '../../../scripts/presentation-layer';
  import { onMount, tick } from 'svelte';
  import type { Chat } from '../../../types/wa';
  import { waForwardBlocked } from '../../../lib/tauri/forward';
  import { waChatsList } from '../../../lib/tauri/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { getChatsStore } from '../../../scripts/chats-store.svelte';
  import { forwarding, type ForwardRequest } from '../../../scripts/forward.svelte';
  import { destinations, MAX_SENDS, MAX_TARGETS, maxTargets, toggleTarget } from '../../../scripts/forward-logic';
  import ForwardTargets from './ForwardTargets.svelte';

  let { request }: { request: ForwardRequest } = $props();

  const BUTTON = 'min-h-10 rounded-full px-gutter-lg font-label text-label-md focus-visible:outline-2 '
    + 'focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50';

  const store = getChatsStore(isTauriRuntime());
  let dialog = $state<HTMLDialogElement>();
  let search = $state<HTMLInputElement>();
  let confirmButton = $state<HTMLButtonElement>();
  let query = $state('');
  let contacts = $state.raw<Chat[]>([]);
  let blocked = $state.raw<ReadonlySet<string> | null>(null);
  let selected = $state.raw<Chat[]>([]);
  let confirming = $state(false);
  let seq = 0;

  const list = $derived(destinations(
    [...store.activeChats, ...store.communityChats, ...store.archivedChats], contacts, query, blocked,
  ));
  const count = $derived(request.messages.length);
  const max = $derived(maxTargets(request.messages));
  const messagesLabel = $derived(count === 1 ? '1 mensaje' : `${count} mensajes`);
  const chatsLabel = $derived(selected.length === 1 ? '1 chat' : `${selected.length} chats`);

  /** La agenda sin conversación solo se consulta al escribir. */
  async function findContacts(): Promise<void> {
    const current = ++seq;
    const needle = query.trim();
    if (!needle || !isTauriRuntime()) { contacts = []; return; }
    try {
      const page = await waChatsList({ filter: 'all', archived: false, query: needle.slice(0, 100), limit: 100, cursor: null });
      if (current === seq) contacts = page.chats.filter((chat) => chat.contact_only);
    } catch {
      if (current === seq) contacts = [];
    }
  }

  async function review(): Promise<void> {
    confirming = true;
    await tick();
    confirmButton?.focus();
  }

  async function back(): Promise<void> {
    confirming = false;
    await tick();
    search?.focus();
  }

  onMount(() => {
    const stop = store.start();
    const before = document.activeElement as HTMLElement | null;
    dialog?.showModal();
    search?.focus();
    void waForwardBlocked().then(({ jids }) => { blocked = new Set(jids); }).catch(() => {});
    return () => {
      seq += 1;
      stop();
      dialog?.close();
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  });
</script>

<dialog
  {@attach indicatorDialog}
  bind:this={dialog}
  aria-labelledby="forward-title"
  class="forward-dialog glass-menu m-auto w-full max-w-md flex-col gap-gutter-sm rounded-2xl p-gutter-lg text-on-surface"
  oncancel={(event) => { event.preventDefault(); forwarding.close(); }}
>
  <h2 id="forward-title" class="font-label text-headline-sm text-on-surface">
    {confirming ? `¿Reenviar ${messagesLabel} a ${chatsLabel}?` : `Reenviar ${messagesLabel}`}
  </h2>
  {#if request.skipped > 0}
    <p class="font-body text-body-sm text-on-surface-variant">
      {request.skipped === 1 ? '1 mensaje no se puede reenviar y se omite.' : `${request.skipped} mensajes no se pueden reenviar y se omiten.`}
    </p>
  {/if}
  {#if max === 0}
    <p class="rounded-xl bg-surface-container-high p-gutter-sm font-body text-body-sm text-on-surface">
      Cada confirmación admite como mucho {MAX_SENDS} envíos: selecciona menos mensajes.
    </p>
  {:else if max === 1 && request.messages.some((message) => (message.forwarded ?? 0) >= 5)}
    <p class="rounded-xl bg-surface-container-high p-gutter-sm font-body text-body-sm text-on-surface">
      {count === 1 ? 'Este mensaje se ha reenviado muchas veces' : 'Hay un mensaje reenviado muchas veces'}:
      solo puede ir a un chat cada vez, para frenar las cadenas y proteger tu cuenta.
    </p>
  {:else if max < MAX_TARGETS}
    <p class="rounded-xl bg-surface-container-high p-gutter-sm font-body text-body-sm text-on-surface">
      Máximo {MAX_SENDS} envíos por confirmación: con {count} mensajes, hasta {max} {max === 1 ? 'chat' : 'chats'}.
    </p>
  {/if}
  {#if confirming}
    <ul class="min-h-0 flex-1 overflow-y-auto font-body text-body-md">
      {#each selected as chat (chat.jid)}<li data-private class="truncate py-0.5" dir="auto">{chat.name}</li>{/each}
    </ul>
  {:else}
    <input
      bind:this={search}
      bind:value={query}
      oninput={() => void findContacts()}
      type="search"
      aria-label="Buscar chats y contactos"
      placeholder="Buscar chats y contactos"
      autocomplete="off"
      class="glass-field min-h-10 rounded-full px-gutter-md font-body text-body-md text-on-surface
        placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-primary"
    />
    <div class="min-h-0 flex-1 overflow-y-auto">
      <ForwardTargets {list} {selected} {max} ontoggle={(chat) => (selected = toggleTarget(selected, chat, max))} />
    </div>
    <p role="status" class="font-body text-body-sm text-on-surface-variant">
      {selected.length} de {max} {max === 1 ? 'chat' : 'chats'}
    </p>
  {/if}
  <div class="flex flex-wrap justify-end gap-gutter-sm">
    <button type="button" class="{BUTTON} text-on-surface hover:bg-surface-container-high"
      onclick={() => (confirming ? void back() : forwarding.close())}>{confirming ? 'Atrás' : 'Cancelar'}</button>
    {#if confirming}
      <button bind:this={confirmButton} type="button" class="{BUTTON} bg-primary text-on-primary"
        onclick={() => forwarding.confirm(selected)}>Reenviar a {chatsLabel}</button>
    {:else}
      <button type="button" class="{BUTTON} bg-primary text-on-primary" disabled={selected.length === 0}
        onclick={() => void review()}>Continuar ({selected.length})</button>
    {/if}
  </div>
</dialog>

<style>
  .forward-dialog[open] {
    display: flex;
    height: min(36rem, calc(100dvh - 2rem));
    max-width: min(28rem, calc(100vw - 2rem));
  }

  .forward-dialog::backdrop {
    background: rgb(0 0 0 / 45%);
  }

  .forward-dialog :is(h2) {
    font-size: calc(17px * var(--app-text-scale, 1));
    line-height: calc(24px * var(--app-text-scale, 1));
  }
</style>
