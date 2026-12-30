<script lang="ts">
  import { placeMenuHole, removeMenuHole } from '../../../scripts/menu-holes';
  import type { Participant } from '../../../types/people';
  import { initialsFor } from '../../../scripts/chats-logic';
  import { mentionListPlacement, mentionSecondary } from '../../../scripts/mentions-compose';
  import { memberName } from '../../../scripts/people-logic';

  interface Props {
    id: string;
    items: Participant[];
    activeIndex: number;
    onchoose: (index: number) => void;
  }
  let { id, items, activeIndex, onchoose }: Props = $props();
  let listEl = $state<HTMLDivElement | null>(null);
  const rows = $derived(items.map((member) => {
    const name = memberName(member);
    const secondary = mentionSecondary(member);
    return { member, name, secondary, label: secondary ? `${name}, ${secondary}` : name };
  }));

  /** Saca la lista del `form` con `backdrop-filter` y la apoya sobre todo el compositor. */
  function portal(node: HTMLElement) {
    const anchor = node.closest<HTMLElement>('[data-composer-root]')
      ?? node.closest<HTMLElement>('footer')
      ?? node.parentElement;
    function place(): void {
      const rect = anchor?.getBoundingClientRect();
      if (!rect) return;
      const next = mentionListPlacement(rect, { width: window.innerWidth, height: window.innerHeight });
      const width = `${next.width}px`;
      const left = `${next.left}px`;
      const bottom = `${next.bottom}px`;
      const maxHeight = `${next.maxHeight}px`;
      if (node.style.width !== width) node.style.width = width;
      if (node.style.left !== left) node.style.left = left;
      if (node.style.bottom !== bottom) node.style.bottom = bottom;
      if (node.style.maxHeight !== maxHeight) node.style.maxHeight = maxHeight;
      placeMenuHole(node);
    }
    document.body.appendChild(node);
    place();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    observer?.observe(node);
    if (anchor) observer?.observe(anchor);
    const mutations = typeof MutationObserver === 'undefined' ? null : new MutationObserver(place);
    if (anchor && mutations) mutations.observe(anchor, { childList: true, subtree: true });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return {
      destroy() {
        observer?.disconnect();
        mutations?.disconnect();
        window.removeEventListener('resize', place);
        window.removeEventListener('scroll', place, true);
        removeMenuHole(node);
        node.remove();
      },
    };
  }

  $effect(() => {
    const active = `${id}-option-${activeIndex}`;
    if (!listEl) return;
    document.getElementById(active)?.scrollIntoView({ block: 'nearest' });
  });
</script>

<div
  bind:this={listEl}
  {id}
  use:portal
  role="listbox"
  aria-label="Miembros del grupo"
  class="glass-menu motion-popup fixed z-30 flex max-h-64 flex-col overflow-y-auto overscroll-contain
    rounded-2xl p-1.5 shadow-lg"
>
  {#each rows as { member, name, secondary, label }, index (member.jid)}
    <div
      id={`${id}-option-${index}`}
      data-private
      role="option"
      tabindex="-1"
      aria-selected={index === activeIndex}
      aria-label={label}
      title={name}
      onpointerdown={(event) => { event.preventDefault(); onchoose(index); }}
      class="flex min-h-11 shrink-0 cursor-pointer items-center gap-gutter-sm rounded-xl px-gutter-sm py-1.5
        text-left {index === activeIndex
          ? 'bg-secondary-container text-on-secondary-container'
          : 'text-on-surface hover:bg-surface-container-high/70'}"
    >
      <span aria-hidden="true" class="inline-flex h-8 w-8 shrink-0 items-center justify-center
        rounded-full bg-surface-container-highest font-label text-label-md">
        {initialsFor(name)}
      </span>
      <span class="flex min-w-0 flex-1 flex-col">
        <span dir="auto" class="line-clamp-2 break-words font-body text-body-md">{name}</span>
        {#if secondary}
          <span class="truncate font-body text-body-sm {index === activeIndex ? 'opacity-80' : 'text-on-surface-variant'}">
            {secondary}
          </span>
        {/if}
      </span>
    </div>
  {/each}
</div>
