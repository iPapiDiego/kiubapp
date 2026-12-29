<script lang="ts">
  import { indicatorDialog } from '../../../scripts/presentation-layer';
  import { onMount, tick } from 'svelte';
  import type { Chat } from '../../../types/wa';
  import { waForwardBlocked } from '../../../lib/tauri/forward';
  import { waChatsList } from '../../../lib/tauri/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { getChatsStore } from '../../../scripts/chats-store.svelte';
  import { forwarding, type ForwardRequest } from '../../../scripts/forward.svelte';
  import {
    destinations, forwardPreviewList, MAX_SENDS, MAX_TARGETS, maxTargets, toggleTarget,
  } from '../../../scripts/forward-logic';
  import { loadChatAvatar, subscribeChatAvatar } from '../../../scripts/chat-avatar';
  import { initialsFor } from '../../../scripts/chats-logic';
  import { formatFileSize, loadThumbnail } from '../../../scripts/conversation-media';
  import Icon from '../../ui/Icon.svelte';
  import ForwardTargets from './ForwardTargets.svelte';

  let { request }: { request: ForwardRequest } = $props();

  const BUTTON = 'min-h-10 rounded-full px-gutter-lg font-label text-label-md focus-visible:outline-2 '
    + 'focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50';
  const CONTACTS_DEBOUNCE_MS = 160;

  const native = isTauriRuntime();
  const store = getChatsStore(native);
  let dialog = $state<HTMLDialogElement>();
  let search = $state<HTMLInputElement>();
  let confirmButton = $state<HTMLButtonElement>();
  let query = $state('');
  let contacts = $state.raw<Chat[]>([]);
  let blocked = $state.raw<ReadonlySet<string> | null>(null);
  let selected = $state.raw<Chat[]>([]);
  let confirming = $state(false);
  let previewThumbs = $state<Record<string, string>>({});
  let photos = $state<Record<string, string | null>>({});
  let seq = 0;
  let contactsTimer: ReturnType<typeof setTimeout> | undefined;

  const list = $derived(destinations(
    [...store.activeChats, ...store.communityChats, ...store.archivedChats], contacts, query, blocked,
  ));
  const count = $derived(request.messages.length);
  const max = $derived(maxTargets(request.messages));
  const messagesLabel = $derived(count === 1 ? '1 mensaje' : `${count} mensajes`);
  const chatsLabel = $derived(selected.length === 1 ? '1 chat' : `${selected.length} chats`);
  const preview = $derived(forwardPreviewList(request.messages, 4));
  const previewCards = $derived(preview.items.map((item) => ({
    id: item.id, summary: item.preview, thumb: previewThumbs[item.id] ?? '',
  })));
  const photoFor = (jid: string): string => photos[jid] ?? '';

  // Solo la miniatura incrustada o ya en caché del mensaje; nunca se descarga el archivo.
  $effect(() => {
    const items = preview.items;
    let alive = true;
    for (const item of items) {
      if (!item.preview.thumb || item.preview.kind === 'locked') continue;
      const message = request.messages.find((entry) => entry.id === item.id);
      if (!message) continue;
      void loadThumbnail(native, message).then((url) => {
        if (alive && url) previewThumbs = { ...previewThumbs, [item.id]: url };
      });
    }
    return () => { alive = false; };
  });

  /** La agenda sin conversación solo se consulta al escribir, con una pausa breve. */
  async function findContacts(): Promise<void> {
    const current = ++seq;
    const needle = query.trim();
    if (!needle || !native) { contacts = []; return; }
    try {
      const page = await waChatsList({ filter: 'all', archived: false, query: needle.slice(0, 100), limit: 100, cursor: null });
      if (current === seq) contacts = page.chats.filter((chat) => chat.contact_only);
    } catch {
      if (current === seq) contacts = [];
    }
  }

  function onQueryInput(): void {
    clearTimeout(contactsTimer);
    if (!query.trim()) { seq += 1; contacts = []; return; }
    contactsTimer = setTimeout(() => { void findContacts(); }, CONTACTS_DEBOUNCE_MS);
  }

  function toggle(chat: Chat): void {
    selected = toggleTarget(selected, chat, max);
  }

  /** Foto de un chip o destinatario: mismo servicio de avatares que la lista de chats. */
  function visibleAvatar(jid: string) {
    return (node: HTMLElement): (() => void) => {
      if (!native) return () => {};
      let stop: (() => void) | null = null;
      let observer: IntersectionObserver | null = null;
      const start = (): void => {
        if (stop) return;
        observer?.disconnect();
        observer = null;
        stop = subscribeChatAvatar(jid, (png) => { photos = { ...photos, [jid]: png }; });
        void loadChatAvatar(jid);
      };
      if (typeof IntersectionObserver === 'undefined') {
        start();
      } else {
        observer = new IntersectionObserver((entries) => {
          if (entries.some((entry) => entry.isIntersecting)) start();
        }, { rootMargin: '60px' });
        observer.observe(node);
      }
      return () => {
        observer?.disconnect();
        observer = null;
        stop?.();
        stop = null;
      };
    };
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
      clearTimeout(contactsTimer);
      stop();
      dialog?.close();
      if (before?.isConnected) before.focus({ preventScroll: true });
    };
  });
</script>

{#snippet previewStrip()}
  {#if preview.items.length > 0}
    <section aria-label="Vista previa de lo que se reenvía" class="flex shrink-0 flex-col gap-gutter-xs">
      <div class="flex items-baseline justify-between gap-gutter-sm">
        <h3 class="font-label text-label-sm text-on-surface-variant">Se reenvía</h3>
        {#if preview.more > 0}
          <span class="font-body text-body-sm text-on-surface-variant">y {preview.more} más</span>
        {/if}
      </div>
      <div class="flex gap-gutter-xs overflow-x-auto pb-0.5">
        {#each previewCards as item (item.id)}
          <div data-private class="flex w-36 shrink-0 flex-col gap-gutter-xs rounded-xl border
            border-glass-specular/70 bg-surface-container-lowest/45 p-gutter-xs">
            {#if item.summary.kind === 'locked'}
              <div class="flex h-12 items-center gap-gutter-xs rounded-lg bg-surface-container-high/60
                px-gutter-xs text-on-surface-variant">
                <Icon name="visibility_off" class="h-4 w-4 shrink-0" />
                <span class="font-body text-body-sm">Ver una vez</span>
              </div>
            {:else if item.summary.kind === 'media'}
              {#if item.thumb}
                <img src={item.thumb} alt="" decoding="async"
                  class="h-16 w-full rounded-lg border border-glass-specular/60 object-cover" />
              {:else}
                <div class="flex h-12 items-center justify-center rounded-lg bg-surface-container-high/60
                  text-on-surface-variant">
                  <Icon name={item.summary.label === 'Vídeo' ? 'movie' : item.summary.label === 'Sticker' ? 'mood' : 'image'}
                    class="h-5 w-5" />
                </div>
              {/if}
              <span class="font-label text-label-sm text-on-surface">{item.summary.label}</span>
              {#if item.summary.text}
                <span class="line-clamp-2 font-body text-body-sm text-on-surface-variant">{item.summary.text}</span>
              {/if}
            {:else if item.summary.kind === 'document'}
              {#if item.thumb}
                <img src={item.thumb} alt="" decoding="async"
                  class="h-16 w-full rounded-lg border border-glass-specular/60 object-cover" />
              {:else}
                <div class="flex h-12 items-center justify-center rounded-lg bg-surface-container-high/60 text-primary">
                  <Icon name="description" class="h-5 w-5" />
                </div>
              {/if}
              <span class="truncate font-label text-label-sm text-on-surface" title={item.summary.name}>{item.summary.name}</span>
              <span class="truncate font-body text-body-sm text-on-surface-variant">
                {item.summary.label}{#if item.summary.size > 0} · {formatFileSize(item.summary.size)}{/if}
              </span>
            {:else if item.summary.kind === 'text'}
              <span class="line-clamp-3 font-body text-body-sm text-on-surface">{item.summary.text}</span>
            {:else}
              <span class="font-label text-label-sm text-on-surface">{item.summary.label}</span>
            {/if}
          </div>
        {/each}
      </div>
    </section>
  {/if}
{/snippet}

<dialog
  {@attach indicatorDialog}
  bind:this={dialog}
  aria-labelledby="forward-title"
  class="forward-dialog glass-menu m-auto w-full max-w-md flex-col gap-gutter-sm rounded-2xl p-gutter-lg text-on-surface"
  oncancel={(event) => { event.preventDefault(); forwarding.close(); }}
>
  <h2 id="forward-title" class="shrink-0 font-label text-headline-sm text-on-surface">
    {confirming ? `¿Reenviar ${messagesLabel} a ${chatsLabel}?` : `Reenviar ${messagesLabel}`}
  </h2>
  {#if request.skipped > 0}
    <p class="shrink-0 font-body text-body-sm text-on-surface-variant">
      {request.skipped === 1 ? '1 mensaje no se puede reenviar y se omite.' : `${request.skipped} mensajes no se pueden reenviar y se omiten.`}
    </p>
  {/if}
  {#if max === 0}
    <p class="shrink-0 rounded-xl bg-surface-container-high p-gutter-sm font-body text-body-sm text-on-surface">
      Cada confirmación admite como mucho {MAX_SENDS} envíos: selecciona menos mensajes.
    </p>
  {:else if max === 1 && request.messages.some((message) => (message.forwarded ?? 0) >= 5)}
    <p class="shrink-0 rounded-xl bg-surface-container-high p-gutter-sm font-body text-body-sm text-on-surface">
      {count === 1 ? 'Este mensaje se ha reenviado muchas veces' : 'Hay un mensaje reenviado muchas veces'}:
      solo puede ir a un chat cada vez, para frenar las cadenas y proteger tu cuenta.
    </p>
  {:else if max < MAX_TARGETS}
    <p class="shrink-0 rounded-xl bg-surface-container-high p-gutter-sm font-body text-body-sm text-on-surface">
      Máximo {MAX_SENDS} envíos por confirmación: con {count} mensajes, hasta {max} {max === 1 ? 'chat' : 'chats'}.
    </p>
  {/if}

  {@render previewStrip()}

  {#if confirming}
    <section aria-label="Destinatarios" class="flex min-h-0 flex-col gap-gutter-xs">
      <h3 class="font-label text-label-sm text-on-surface-variant">Destinatarios</h3>
      <ul class="flex min-h-0 flex-col gap-gutter-xs overflow-y-auto">
        {#each selected as chat (chat.jid)}
          <li data-private class="flex items-center gap-gutter-sm rounded-xl border border-glass-specular/70
            bg-surface-container-lowest/45 px-gutter-sm py-1.5">
            <span
              {@attach visibleAvatar(chat.jid)}
              aria-hidden="true"
              class="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-full
                border border-glass-specular/80 font-title text-title-sm
                {chat.jid.endsWith('@g.us')
                  ? 'bg-primary-container text-on-primary-container'
                  : 'bg-secondary-container text-on-secondary-container'}"
            >
              {#if photoFor(chat.jid)}
                <img data-private src={photoFor(chat.jid)} alt="" decoding="async" class="h-full w-full object-cover" />
              {:else}
                {initialsFor(chat.name)}
              {/if}
            </span>
            <span class="min-w-0 flex-1 truncate font-body text-body-md text-on-surface" dir="auto">{chat.name}</span>
          </li>
        {/each}
      </ul>
    </section>
  {:else}
    {#if selected.length > 0}
      <ul class="flex max-h-24 shrink-0 flex-wrap gap-gutter-xs overflow-y-auto" aria-label="Chats elegidos">
        {#each selected as chat (chat.jid)}
          <li data-private class="inline-flex max-w-full items-center gap-gutter-xs rounded-full border
            border-glass-specular/80 bg-secondary-container py-0.5 pl-1 pr-1 font-label text-label-sm
            text-on-secondary-container">
            <span
              {@attach visibleAvatar(chat.jid)}
              aria-hidden="true"
              class="flex h-6 w-6 shrink-0 items-center justify-center overflow-hidden rounded-full
                bg-secondary-container font-title text-title-sm text-on-secondary-container"
            >
              {#if photoFor(chat.jid)}
                <img data-private src={photoFor(chat.jid)} alt="" decoding="async" class="h-full w-full object-cover" />
              {:else}
                {initialsFor(chat.name)}
              {/if}
            </span>
            <span class="min-w-0 max-w-32 truncate" dir="auto">{chat.name}</span>
            <button
              type="button"
              onclick={() => toggle(chat)}
              aria-label={`Quitar ${chat.name}`}
              class="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full
                text-on-secondary-container hover:bg-surface-container-high/60
                focus-visible:outline-2 focus-visible:outline-primary"
            >
              <Icon name="close" class="h-3.5 w-3.5" />
            </button>
          </li>
        {/each}
      </ul>
    {/if}
    <div class="glass-field flex min-h-10 shrink-0 items-center gap-gutter-xs rounded-full px-gutter-md
      has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary">
      <Icon name="search" class="h-[18px] w-[18px] shrink-0 text-on-surface-variant" />
      <input
        bind:this={search}
        bind:value={query}
        oninput={onQueryInput}
        type="search"
        aria-label="Buscar chats y contactos"
        placeholder="Buscar chats y contactos"
        autocomplete="off"
        class="min-w-0 flex-1 border-none bg-transparent p-0 font-body text-body-md text-on-surface
          placeholder:text-on-surface-variant focus-visible:outline-none"
      />
    </div>
    <div data-forward-scroll class="min-h-0 flex-1 overflow-y-auto">
      <ForwardTargets {list} {selected} {max} ontoggle={toggle} />
    </div>
    <p role="status" class="shrink-0 font-body text-body-sm text-on-surface-variant">
      {selected.length} de {max} {max === 1 ? 'chat' : 'chats'}
    </p>
  {/if}
  <div class="flex shrink-0 flex-wrap justify-end gap-gutter-sm">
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
    height: fit-content;
    max-height: min(42rem, calc(100dvh - 2rem));
    max-width: min(30rem, calc(100vw - 2rem));
  }

  .forward-dialog::backdrop {
    background: rgb(0 0 0 / 45%);
  }

  .forward-dialog :is(h2) {
    font-size: calc(17px * var(--app-text-scale, 1));
    line-height: calc(24px * var(--app-text-scale, 1));
  }
</style>
