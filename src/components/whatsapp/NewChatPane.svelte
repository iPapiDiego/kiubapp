<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { isTauriRuntime } from '../../lib/platform';
  import { waNewChat } from '../../lib/tauri/new-chat';
  import { createNumberSearch, isRetryable, looksLikeNumber, matchingContacts, newChatMoveFocus, numberSearchInput, shouldCloseNewChat } from '../../scripts/new-chat-logic';
  import { CHAT_OVERSCAN, computeVirtualWindow } from '../../scripts/chats-logic';
  import { chatRowHeight, currentTextScale, subscribeTextScale, type TextScale } from '../../scripts/text-scale';
  import type { NewChatContact } from '../../types/new-chat';
  import Icon from '../ui/Icon.svelte';
  import NewChatContactRow from './NewChatContactRow.svelte';

  let { onback, onopen, demoContacts = [] }: {
    onback: () => void; onopen: (jid: string, name: string) => void; demoContacts?: NewChatContact[];
  } = $props();
  let input = $state('');
  let contacts = $state<NewChatContact[]>([]);
  let loading = $state(true);
  let loadFailed = $state(false);
  let inputEl = $state<HTMLInputElement | null>(null);
  let root = $state<HTMLElement | null>(null);
  let scroller = $state<HTMLDivElement | null>(null);
  let scrollTop = $state(0);
  let viewportHeight = $state(500);
  let textScale = $state<TextScale>(currentTextScale());
  let version = $state(0);
  let alive = true;
  const native = isTauriRuntime();
  const request = native ? waNewChat : async () => ({ status: 'offline' as const });
  const search = createNumberSearch(request, () => { version += 1; });
  const result = $derived.by(() => { version; return search.result(); });
  const busy = $derived.by(() => { version; return search.busy(); });
  const phase = $derived.by(() => { version; return search.phase(); });
  const filtered = $derived(matchingContacts(contacts, input));
  const numeric = $derived(looksLikeNumber(input));
  const rowHeight = $derived(chatRowHeight(textScale));
  const win = $derived(computeVirtualWindow({ scrollTop, viewportHeight, count: filtered.length, rowHeight, overscan: CHAT_OVERSCAN }));
  const visible = $derived(filtered.slice(win.start, win.end));

  function changeInput(event: Event): void {
    input = (event.currentTarget as HTMLInputElement).value;
    if (scroller) scroller.scrollTop = 0;
    scrollTop = 0;
    search.clear();
    if (looksLikeNumber(input)) void search.prepare(numberSearchInput(input));
  }
  function open(jid: string, name: string): void { search.clear(); onopen(jid, name); }
  function searchNumber(): void { if (!busy && (result?.status === 'ready' || isRetryable(result?.status))) void search.lookup(); }
  async function focusContact(index: number): Promise<void> {
    if (index < 0 || index >= filtered.length || !scroller) return;
    const top = index * rowHeight;
    if (top < scroller.scrollTop) scroller.scrollTop = top;
    else if (top + rowHeight > scroller.scrollTop + viewportHeight) scroller.scrollTop = top + rowHeight - viewportHeight;
    scrollTop = scroller.scrollTop;
    await tick();
    root?.querySelector<HTMLButtonElement>(`[data-contact-index="${index}"]`)?.focus({ preventScroll: true });
  }
  function searchEntry(): HTMLButtonElement | null { return root?.querySelector('[data-search-entry]') ?? null; }
  function handleKeys(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      const dialog = [...document.querySelectorAll<HTMLElement>('dialog[open], [role="dialog"], [role="alertdialog"]')]
        .some((element) => element.getClientRects().length > 0);
      if (shouldCloseNewChat(dialog, event.defaultPrevented)) { event.preventDefault(); search.clear(); onback(); }
      return;
    }
    if (!root?.contains(document.activeElement)) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const focused = document.activeElement as HTMLElement;
      const index = focused.dataset.contactIndex === undefined ? -1 : Number(focused.dataset.contactIndex);
      if (event.key === 'ArrowDown' && focused === inputEl && searchEntry()) {
        event.preventDefault(); searchEntry()?.focus(); return;
      }
      if (event.key === 'ArrowUp' && index <= 0) {
        event.preventDefault(); if (index === 0 && searchEntry()) searchEntry()?.focus(); else inputEl?.focus(); return;
      }
      const next = newChatMoveFocus(index, event.key, filtered.length);
      if (next >= 0) { event.preventDefault(); void focusContact(next); }
    } else if (event.key === 'Enter' && document.activeElement === inputEl) {
      event.preventDefault();
      if (result?.status === 'ready' || isRetryable(result?.status)) searchNumber();
      else if (result?.status === 'found' && result.jid) open(result.jid, result.name || result.phone || 'Contacto');
      else if (!numeric && filtered[0]) open(filtered[0].jid, filtered[0].name);
    }
  }
  $effect(() => {
    const element = scroller;
    if (!element) return;
    viewportHeight = element.clientHeight;
    const observer = new ResizeObserver(() => { if (element.clientHeight) viewportHeight = element.clientHeight; });
    observer.observe(element);
    return () => observer.disconnect();
  });
  onMount(() => {
    void tick().then(() => inputEl?.focus());
    const locked = (event: Event): void => {
      if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) { search.clear(); onback(); }
    };
    window.addEventListener('shell-lock-changed', locked);
    const stopScale = subscribeTextScale((value) => { textScale = value; });
    if (native) {
      void waNewChat('contacts').then((value) => {
        if (!alive) return;
        if (value.status !== 'contacts') loadFailed = true;
        else contacts = value.contacts ?? [];
      }).catch(() => { if (alive) loadFailed = true; }).finally(() => { if (alive) loading = false; });
    } else { contacts = demoContacts; loading = false; }
    return () => { alive = false; search.clear(); stopScale(); window.removeEventListener('shell-lock-changed', locked); };
  });
</script>

<svelte:window onkeydown={handleKeys} />
<section bind:this={root} aria-label="Nuevo chat" class="flex min-h-0 flex-1 flex-col gap-gutter-md">
  <header data-window-title class="flex items-center gap-gutter-sm px-gutter-xs">
    <button type="button" aria-label="Volver a chats" onclick={onback} class="glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-on-surface focus-visible:outline-2 focus-visible:outline-primary">
      <Icon name="arrow_back" class="h-5 w-5" />
    </button>
    <h1 class="font-headline text-headline-lg text-on-surface">Nuevo chat</h1>
  </header>
  <form role="search" onsubmit={(event) => { event.preventDefault(); searchNumber(); }} class="glass-field flex items-center gap-gutter-xs rounded-full px-gutter-md py-gutter-sm">
    <Icon name="search" class="h-[18px] w-[18px] text-on-surface-variant" />
    <input data-private type="search" aria-label="Buscar por nombre o número" placeholder="Nombre o número" value={input} oninput={changeInput} bind:this={inputEl} class="w-full border-none bg-transparent p-0 font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-none" />
  </form>
  <div class="min-h-0 flex flex-1 flex-col" aria-label="Contactos">
    {#if numeric}
      <div data-private aria-live="polite" class="mb-gutter-sm">
        {#if busy}<p class="p-gutter-sm text-on-surface-variant">{phase === 'prepare' ? 'Preparando número…' : 'Comprobando…'}</p>
        {:else if result?.status === 'ready'}
          <button data-search-entry type="button" onclick={searchNumber} class="chat-row w-full rounded-lg border border-transparent px-gutter-md py-gutter-sm text-left text-on-surface hover:bg-surface-container-lowest/50 focus-visible:outline-2 focus-visible:outline-primary">Buscar {result.phone}</button>
        {:else if result?.status === 'found' && result.jid}
          <button data-search-entry type="button" onclick={() => open(result.jid!, result.name || result.phone || 'Contacto')} class="chat-row flex w-full items-center gap-gutter-sm rounded-lg border border-transparent px-gutter-md py-gutter-sm text-left text-on-surface hover:bg-surface-container-lowest/50 focus-visible:outline-2 focus-visible:outline-primary">
            {#if result.avatar}<img src={result.avatar} alt="" class="h-10 w-10 rounded-full object-cover" />{:else}<Icon name="person" class="h-8 w-8 text-primary" />{/if}
            <span><span class="block">{result.name || result.phone}{result.own ? ' (Tú)' : ''}</span><span class="block text-on-surface-variant">{result.phone}</span></span>
          </button>
        {:else if result?.status === 'not_found'}<p class="p-gutter-sm text-on-surface-variant">Este número no está en WhatsApp</p>
        {:else if result?.status === 'offline'}<p class="p-gutter-sm text-on-surface-variant">Sin conexión. Inténtalo cuando vuelvas a conectarte.</p>
        {:else if result?.status === 'limited'}<p class="p-gutter-sm text-on-surface-variant">Has alcanzado el límite de búsquedas. Espera un minuto.</p>
        {:else if result?.status === 'incomplete'}<p class="p-gutter-sm text-on-surface-variant">Revisa el número: está incompleto o no es válido.</p>
        {:else if result?.status === 'unavailable'}<p class="p-gutter-sm text-on-surface-variant">No se pudo comprobar el número. Inténtalo de nuevo.</p>{/if}
        {#if result && isRetryable(result.status)}
          <button data-search-entry type="button" onclick={searchNumber} class="chat-row w-full rounded-lg border border-transparent px-gutter-md py-gutter-sm text-left text-primary hover:bg-surface-container-lowest/50 focus-visible:outline-2 focus-visible:outline-primary">Reintentar</button>
        {/if}
      </div>
    {/if}
    <h2 class="px-gutter-sm py-gutter-xs font-label text-label-sm text-on-surface-variant">Contactos</h2>
    {#if loading}<p role="status" class="p-gutter-sm text-on-surface-variant">Cargando contactos…</p>
    {:else if loadFailed}<p class="p-gutter-sm text-on-surface-variant">No se pudieron cargar los contactos.</p>
    {:else if filtered.length === 0}<p class="p-gutter-sm text-on-surface-variant">No hay contactos que coincidan.</p>
    {:else}
      <div bind:this={scroller} data-new-chat-scroll onscroll={() => { if (scroller) scrollTop = scroller.scrollTop; }} class="scrollbar-overlay min-h-0 flex-1 overflow-y-auto">
        <div class="relative w-full" style={`height: ${win.totalHeight}px`}>
          <div class="absolute inset-x-0 flex flex-col" style={`transform: translateY(${win.offsetTop}px)`}>
            {#each visible as contact, index (contact.jid)}
              <div class="shrink-0" style={`height: ${rowHeight}px`}>
                <NewChatContactRow {contact} index={win.start + index} onopen={open} />
              </div>
            {/each}
          </div>
        </div>
      </div>
    {/if}
  </div>
</section>
