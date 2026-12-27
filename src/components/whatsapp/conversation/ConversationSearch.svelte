<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import type { MessageSearchResult } from '../../../types/wa';
  import { ConversationSearch, searchExcerpt, searchStatusText } from '../../../scripts/conversation-search';
  import Icon from '../../ui/Icon.svelte';
  let {
    jid,
    onclose,
    onjump,
    inputId,
    active,
  }: {
    jid: string; onclose: () => void; onjump: (id: string, jid: string) => void;
    inputId?: string; active?: boolean;
  } = $props();
  let version = $state(0);
  const search = new ConversationSearch(untrack(() => jid), () => { version++; });
  const searchId = $derived(inputId ?? 'chat-search');
  const isActive = (): boolean => active !== false;
  let input = $state<HTMLInputElement>();
  let value = $state('');
  const view = $derived.by(() => { version; return { results: search.results, index: search.index, loading: search.loading, error: search.error, cursor: search.cursor, query: search.query }; });
  const button = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-on-surface hover:bg-secondary-container focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40';
  $effect(() => { void tick().then(() => input?.focus()); });
  onDestroy(() => search.reset());
  function choose(result: MessageSearchResult | null): void { if (result) onjump(result.id, jid); }
  const blockedEscape = new WeakSet<KeyboardEvent>();
  onMount(() => {
    const capture = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && [...document.querySelectorAll('[role=dialog], [role=menu], dialog[open]')].some((el) => el.getClientRects().length > 0)) blockedEscape.add(event);
    };
    window.addEventListener('keydown', capture, true);
    return () => window.removeEventListener('keydown', capture, true);
  });
  function key(event: KeyboardEvent): void {
    if (event.key === 'Escape' && isActive() && !event.defaultPrevented && !blockedEscape.has(event)) { event.preventDefault(); event.stopPropagation(); onclose(); }
    else if (isActive() && event.key === 'Enter' && event.target === input) { event.preventDefault(); void search.move(event.shiftKey ? -1 : 1).then(choose); }
  }
  function scroll(event: Event): void {
    const el = event.currentTarget as HTMLElement;
    if (view.cursor && !view.loading && el.scrollTop + el.clientHeight >= el.scrollHeight - 32) void search.load();
  }
</script>
<svelte:window onkeydown={key} />
<div role="search" class="glass-field rounded-2xl p-2 text-on-surface">
  <div class="flex items-center gap-1">
    <label class="sr-only" for={searchId}>Buscar mensajes en este chat</label>
    <input bind:this={input} bind:value oninput={() => search.setQuery(value)} id={searchId} data-chat-search maxlength="100" placeholder="Buscar en el chat" class="min-w-0 flex-1 rounded-lg bg-transparent px-2 py-2 text-on-surface focus-visible:outline-2 focus-visible:outline-primary" />
    <span class="shrink-0 text-label-sm" aria-live="polite">{searchStatusText(view.results.length, view.index, Boolean(view.cursor))}</span>
    <button type="button" class={button} aria-label="Resultado anterior" disabled={view.index <= 0} onclick={() => void search.move(-1).then(choose)}><Icon name="arrow_upward" class="h-5 w-5" /></button>
    <button type="button" class={button} aria-label="Resultado siguiente" disabled={!view.results.length || (view.index >= view.results.length - 1 && !view.cursor)} onclick={() => void search.move(1).then(choose)}><Icon name="arrow_upward" class="h-5 w-5 rotate-180" /></button>
    <button type="button" class={button} aria-label="Cerrar búsqueda" onclick={onclose}><Icon name="close" class="h-5 w-5" /></button>
  </div>
  {#if view.loading}<p role="status" class="px-2 text-body-sm">Buscando…</p>{/if}
  {#if view.error}<div role="alert" class="px-2 text-body-sm">No se pudo buscar. <button class="min-h-9 text-primary underline" onclick={() => void search.load()}>Reintentar</button></div>
  {:else if !view.loading && view.query.length >= 2 && !view.results.length}<p role="status" class="px-2 text-body-sm">No hay mensajes con “{view.query}”</p>{/if}
  {#if view.results.length}
    <div class="max-h-36 overflow-y-auto" onscroll={scroll}>
      {#each view.results as result, i (result.id)}
        {@const parts = searchExcerpt(result.snippet, view.query)}
        <button type="button" data-private class="flex min-h-9 w-full flex-col rounded-lg px-2 py-1 text-left hover:bg-secondary-container {view.index === i ? 'bg-secondary-container text-on-secondary-container' : ''}" onclick={() => choose(search.select(i))}>
          <span class="text-label-sm">{result.from_me ? 'Tú' : result.sender_name} · {new Date(result.timestamp * 1000).toLocaleDateString()}</span>
          <span class="line-clamp-2 text-body-sm">{parts[0]}<mark class="bg-primary text-on-primary">{parts[1]}</mark>{parts[2]}</span>
        </button>
      {/each}
    </div>
  {/if}
</div>
