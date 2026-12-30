<script lang="ts">
  import { placeMenuHole, removeMenuHole } from '../../../scripts/menu-holes';
  import type { Reaction } from '../../../types/wa';
  import { placeNearAnchor, resolveLayerBounds } from '../../../scripts/floating-placement';
  import { setMotionOriginFromRect } from '../../../scripts/message-motion';
  import { nextMenuIndex } from '../../../scripts/menu-navigation';
  import QuickReactions from './QuickReactions.svelte';

  interface Props {
    reactions: Reaction[];
    /** Emojis que acaban de sumarse y deben rebotar. */
    popped?: string[];
    onpopped?: () => void;
    align?: 'left' | 'right';
    open: boolean;
    interactive?: boolean;
    anchor?: HTMLElement | null;
    onclose: () => void;
    onpick: (emoji: string) => void;
    onmore: () => void;
  }
  let {
    reactions,
    popped = [],
    onpopped,
    align = 'left',
    open,
    interactive = true,
    anchor = null,
    onclose,
    onpick,
    onmore,
  }: Props = $props();

  const PILL = 'inline-flex items-center gap-1 rounded-full border border-glass-specular '
    + 'glass-tint [--glass-tint-o:90%] px-gutter-sm py-0.5 shadow-sm';
  const PILL_BUTTON = `${PILL} tap-pop hover:bg-surface-container-high `
    + 'focus-visible:bg-surface-container-high focus-visible:outline-primary';

  let panel = $state<HTMLElement | null>(null);

  /** Saca el fondo del contenedor con `backdrop-filter` para que el panel flote de verdad. */
  function teleport(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  /** Coloca el selector junto a la burbuja dentro del área visible de mensajes o, si no cabe, de la ventana. */
  function popover(node: HTMLElement, currentAnchor: HTMLElement | null) {
    let target = currentAnchor;
    document.body.appendChild(node);
    function place(): void {
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const viewport = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
      const log = target.closest<HTMLElement>('[role="log"]');
      const preferred = log ? log.getBoundingClientRect() : viewport;
      const size = { width: node.offsetWidth, height: node.offsetHeight };
      const bounds = resolveLayerBounds(size, preferred, viewport);
      const pos = placeNearAnchor(
        rect,
        size,
        bounds,
        { align: align === 'right' ? 'end' : 'start', gap: 8 },
      );
      node.style.left = `${pos.left}px`;
      node.style.top = `${pos.top}px`;
      setMotionOriginFromRect(node, rect, pos, align === 'right' ? 'end' : 'start');
      placeMenuHole(node);
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(node);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return {
      update(next: HTMLElement | null) {
        target = next;
        place();
      },
      destroy() {
        observer.disconnect();
        window.removeEventListener('resize', place);
        window.removeEventListener('scroll', place, true);
        removeMenuHole(node);
        node.remove();
      },
    };
  }

  function focusables(): HTMLButtonElement[] {
    if (!panel) return [];
    return Array.from(panel.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
  }

  $effect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      if (!panel) return;
      const preferred = panel.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
      (preferred ?? focusables()[0])?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  });

  function onPanelKey(event: KeyboardEvent): void {
    if (event.key === 'Escape' || event.key === 'Tab') {
      onclose();
      if (event.key === 'Escape') event.preventDefault();
      return;
    }
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    const items = focusables();
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const key = event.key === 'ArrowRight' ? 'ArrowDown' : 'ArrowUp';
    const next = nextMenuIndex(key, current, items.length);
    if (next === null) return;
    event.preventDefault();
    items[next]?.focus({ preventScroll: true });
  }

  function pickQuick(emoji: string): void {
    onpick(emoji);
    onclose();
  }
</script>

<div
  class="relative flex flex-wrap items-center gap-gutter-xs
    {align === 'right' ? 'justify-end' : ''}"
>
  {#each reactions as reaction (reaction.emoji)}
    {#if interactive}
      <button
        type="button"
        data-private
        data-message-part
        aria-pressed={reaction.from_me}
        aria-label={`${reaction.from_me ? 'Quitar mi reacción' : 'Reaccionar con'} ${reaction.emoji} (${reaction.count})`}
        title={reaction.from_me ? 'Quitar mi reacción' : `Reaccionar con ${reaction.emoji}`}
        onclick={() => onpick(reaction.emoji)}
        onanimationend={onpopped}
        class="{PILL_BUTTON} {reaction.from_me ? 'ring-1 ring-primary/60' : ''}"
        class:reaction-pop={popped.includes(reaction.emoji)}
      >
        <span class="font-label text-label-sm" aria-hidden="true">{reaction.emoji}</span>
        <span class="font-label text-label-sm tabular-nums text-on-surface">{reaction.count}</span>
      </button>
    {:else}
      <span
        data-private
        data-message-part
        onanimationend={onpopped}
        class="{PILL} {reaction.from_me ? 'ring-1 ring-primary/60' : ''}"
        class:reaction-pop={popped.includes(reaction.emoji)}
      >
        <span class="font-label text-label-sm">{reaction.emoji}</span>
        <span class="font-label text-label-sm tabular-nums text-on-surface">{reaction.count}</span>
      </span>
    {/if}
  {/each}
  {#if open && interactive}
    <button
      type="button"
      tabindex="-1"
      aria-label="Cerrar selector de reacciones"
      oncontextmenu={(event) => { event.preventDefault(); onclose(); }}
      use:teleport
      class="fixed inset-0 z-30 cursor-default"
      onclick={onclose}
    ></button>
    <div
      bind:this={panel}
      use:popover={anchor}
      role="dialog"
      aria-label="Elegir reacción"
      onkeydown={onPanelKey}
      class="glass-menu fixed z-40 flex items-center gap-1 rounded-full p-gutter-xs motion-popup"
    >
      <QuickReactions reactions={reactions} onpick={pickQuick} onmore={onmore} />
    </div>
  {/if}
</div>
