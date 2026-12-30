<script lang="ts">
  import { placeMenuHole, removeMenuHole } from '../../../scripts/menu-holes';
  import type { QuickReply } from '../../../types/quick-replies';
  import { mentionListPlacement } from '../../../scripts/mentions-compose';
  import { quickReplySlash } from '../../../scripts/quick-replies';

  interface Props {
    id: string;
    items: QuickReply[];
    activeIndex: number;
    onchoose: (index: number) => void;
  }
  let { id, items, activeIndex, onchoose }: Props = $props();
  let listEl = $state<HTMLDivElement | null>(null);

  /** Saca la lista del `form` con `backdrop-filter` y la apoya sobre el compositor. */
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
  aria-label="Frases rápidas"
  class="glass-menu motion-popup fixed z-30 flex max-h-64 flex-col overflow-y-auto overscroll-contain
    rounded-2xl p-1.5 shadow-lg"
>
  {#each items as item, index (item.id)}
    <div
      id={`${id}-option-${index}`}
      data-private
      role="option"
      tabindex="-1"
      aria-selected={index === activeIndex}
      aria-label={`${quickReplySlash(item.shortcut)}: ${item.text}`}
      title={quickReplySlash(item.shortcut)}
      onpointerdown={(event) => { event.preventDefault(); onchoose(index); }}
      class="flex min-h-11 shrink-0 cursor-pointer flex-col gap-0.5 rounded-xl px-gutter-sm py-1.5
        text-left {index === activeIndex
          ? 'bg-secondary-container text-on-secondary-container'
          : 'text-on-surface hover:bg-surface-container-high/70'}"
    >
      <span class="font-body text-body-sm {index === activeIndex ? 'text-on-secondary-container' : 'text-primary'}">
        {quickReplySlash(item.shortcut)}
      </span>
      <span class="line-clamp-2 whitespace-pre-line break-words font-body text-body-sm">
        {item.text}
      </span>
    </div>
  {/each}
</div>
