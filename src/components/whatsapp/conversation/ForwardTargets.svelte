<script lang="ts">
  import type { Chat } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { loadChatAvatar, subscribeChatAvatar } from '../../../scripts/chat-avatar';
  import { initialsFor } from '../../../scripts/chats-logic';
  import {
    destinationsTotal, limitDestinations, nextTargetLimit, TARGET_PAGE, type Destinations,
  } from '../../../scripts/forward-logic';
  import Icon from '../../ui/Icon.svelte';

  interface Props { list: Destinations; selected: Chat[]; max: number; ontoggle: (chat: Chat) => void }
  let { list, selected, max, ontoggle }: Props = $props();

  const native = isTauriRuntime();
  let limit = $state(TARGET_PAGE);
  let photos = $state<Record<string, string | null>>({});
  let previousList: Destinations | null = null;

  const total = $derived(destinationsTotal(list));
  const limited = $derived(limitDestinations(list, limit));
  const sections = $derived([
    { id: 'recent', title: 'Recientes', chats: limited.recent },
    { id: 'groups', title: 'Grupos', chats: limited.groups },
    { id: 'contacts', title: 'Contactos', chats: limited.contacts },
  ].filter((section) => section.chats.length > 0));
  const chosen = $derived(new Set(selected.map((chat) => chat.jid)));
  const full = $derived(selected.length >= max);
  const remaining = $derived(Math.max(0, total - limit));
  const isChosen = (jid: string): boolean => chosen.has(jid);
  const photoFor = (jid: string): string => photos[jid] ?? '';

  // Al cambiar la búsqueda se vuelve al primer tramo de filas.
  $effect(() => {
    if (previousList !== list) {
      previousList = list;
      limit = TARGET_PAGE;
    }
  });

  /**
   * Pide la foto con el servicio de avatares solo cuando la fila entra en la
   * zona visible y suelta la suscripción al desmontarse (al salir o cambiar de paso).
   */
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
        }, { root: node.closest('[data-forward-scroll]'), rootMargin: '80px' });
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
</script>

{#each sections as section (section.id)}
  <fieldset class="m-0 border-0 p-0">
    <legend class="px-gutter-sm py-gutter-xs font-label text-label-sm text-primary">{section.title}</legend>
    {#each section.chats as chat (chat.jid)}
      <label class="row group/target flex min-h-11 cursor-pointer items-center gap-gutter-sm rounded-xl
        px-gutter-sm transition-colors duration-state-change
        has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary
        has-[:disabled]:cursor-default has-[:disabled]:opacity-50
        {isChosen(chat.jid) ? 'bg-secondary-container' : 'hover:bg-surface-container-high'}">
        <input
          type="checkbox"
          class="h-5 w-5 shrink-0 accent-primary"
          checked={isChosen(chat.jid)}
          disabled={full && !isChosen(chat.jid)}
          onchange={() => ontoggle(chat)}
        />
        <span
          {@attach visibleAvatar(chat.jid)}
          data-private
          aria-hidden="true"
          class="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full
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
        <span
          data-private
          class="row-name min-w-0 flex-1 truncate font-body text-body-md {isChosen(chat.jid)
            ? 'font-medium text-on-secondary-container'
            : 'text-on-surface'}"
          dir="auto"
        >{chat.name}</span>
        {#if isChosen(chat.jid)}
          <Icon name="check" class="h-[18px] w-[18px] shrink-0 text-primary" />
        {/if}
      </label>
    {/each}
  </fieldset>
{:else}
  <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">No hay chats que coincidan.</p>
{/each}

{#if remaining > 0}
  <div class="flex justify-center p-gutter-xs">
    <button
      type="button"
      onclick={() => { limit = nextTargetLimit(limit, total); }}
      class="min-h-9 rounded-full px-gutter-md font-label text-label-md text-primary
        hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-primary"
    >Mostrar más ({remaining})</button>
  </div>
{/if}

<style>
  .row .row-name {
    font-size: calc(14px * var(--app-text-scale, 1));
    line-height: calc(20px * var(--app-text-scale, 1));
  }
</style>
