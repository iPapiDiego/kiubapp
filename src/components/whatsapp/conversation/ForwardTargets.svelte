<script lang="ts">
  import type { Chat } from '../../../types/wa';
  import type { Destinations } from '../../../scripts/forward-logic';
  import Icon from '../../ui/Icon.svelte';

  interface Props { list: Destinations; selected: Chat[]; max: number; ontoggle: (chat: Chat) => void }
  let { list, selected, max, ontoggle }: Props = $props();

  const sections = $derived([
    { id: 'recent', title: 'Recientes', chats: list.recent },
    { id: 'groups', title: 'Grupos', chats: list.groups },
    { id: 'contacts', title: 'Contactos', chats: list.contacts },
  ].filter((section) => section.chats.length > 0));
  const chosen = $derived(new Set(selected.map((chat) => chat.jid)));
  const full = $derived(selected.length >= max);
</script>

{#each sections as section (section.id)}
  <fieldset class="m-0 border-0 p-0">
    <legend class="px-gutter-sm py-gutter-xs font-label text-label-sm text-primary">{section.title}</legend>
    {#each section.chats as chat (chat.jid)}
      <label class="row flex min-h-11 cursor-pointer items-center gap-gutter-sm rounded-xl px-gutter-sm
        hover:bg-surface-container-high has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary
        has-[:disabled]:cursor-default has-[:disabled]:opacity-50">
        <input
          type="checkbox"
          class="h-5 w-5 shrink-0 accent-primary"
          checked={chosen.has(chat.jid)}
          disabled={full && !chosen.has(chat.jid)}
          onchange={() => ontoggle(chat)}
        />
        <Icon name={chat.jid.endsWith('@g.us') ? 'groups' : 'person'} class="h-5 w-5 shrink-0 text-on-surface-variant" />
        <span data-private class="min-w-0 flex-1 truncate font-body text-on-surface" dir="auto">{chat.name}</span>
      </label>
    {/each}
  </fieldset>
{:else}
  <p class="p-gutter-lg text-center font-body text-body-sm text-on-surface-variant">No hay chats que coincidan.</p>
{/each}

<style>
  .row span {
    font-size: calc(14px * var(--app-text-scale, 1));
    line-height: calc(20px * var(--app-text-scale, 1));
  }
</style>
