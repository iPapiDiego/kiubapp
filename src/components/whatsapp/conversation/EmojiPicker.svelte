<script lang="ts">
  import { placeMenuHole, removeMenuHole } from '../../../scripts/menu-holes';
  import { placeNearAnchor, resolveLayerBounds } from '../../../scripts/floating-placement';
  import { setMotionOriginFromRect } from '../../../scripts/message-motion';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    onpick: (emoji: string) => void;
    onclose: () => void;
  }
  let { onpick, onclose }: Props = $props();

  const CATEGORIES = [
    {
      id: 'caras',
      icon: 'mood',
      title: 'Caras',
      emojis: ['😀', '😃', '😄', '😁', '😊', '🙂', '😉', '😍', '🥰', '😘', '😋', '😎',
        '🤩', '🤔', '😅', '😂', '🥹', '😢', '😭', '😡', '😮', '😴', '🤗', '🤭'],
    },
    {
      id: 'gestos',
      icon: 'thumb_up',
      title: 'Gestos',
      emojis: ['👍', '👎', '👌', '✌️', '🤞', '🙏', '👏', '🙌', '💪', '❤️', '🧡', '💛',
        '💚', '💙', '💜', '🖤', '🔥', '✨', '🎉', '🎁', '💯', '✅', '❌', '👀'],
    },
    {
      id: 'objetos',
      icon: 'lightbulb',
      title: 'Objetos',
      emojis: ['📷', '🎤', '📄', '📎', '📌', '📅', '⏰', '☕', '🍕', '🍰', '🎂', '⚽',
        '🚗', '✈️', '🏖️', '🌊', '🌞', '🌙', '⭐', '💡', '💻', '📱', '🎧', '📚'],
    },
    {
      id: 'simbolos',
      icon: 'favorite',
      title: 'Símbolos',
      emojis: ['❤️', '💔', '💕', '💫', '💥', '❗', '❓', '⚠️', '♻️', '🔔', '🔒', '🔑',
        '⏳', '▶️', '⏸️', '✔️', '➡️', '⬅️', '⬆️', '⬇️'],
    },
  ] as const;

  let active = $state<(typeof CATEGORIES)[number]['id']>('caras');
  const current = $derived(CATEGORIES.find((item) => item.id === active) ?? CATEGORIES[0]);
  let previousFocus: HTMLElement | null = null;

  /** Saca el nodo del `form` con `backdrop-filter` para que el desenfoque del panel sea real. */
  function teleport(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  /** Coloca el panel junto al ancla dentro del área de mensajes o, si no cabe, del viewport. */
  function portal(node: HTMLElement) {
    const anchor = node.parentElement;
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    function place(): void {
      const rect = anchor?.getBoundingClientRect();
      const viewport = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
      const fallback = {
        left: viewport.right - 8,
        top: viewport.bottom - 8,
        right: viewport.right - 8,
        bottom: viewport.bottom - 8,
      };
      const log = anchor?.closest<HTMLElement>('[role="log"]');
      const preferred = log ? log.getBoundingClientRect() : viewport;
      const size = { width: node.offsetWidth, height: node.offsetHeight };
      const bounds = resolveLayerBounds(size, preferred, viewport);
      const pos = placeNearAnchor(
        rect ?? fallback,
        size,
        bounds,
        { gap: 8, align: 'start' },
      );
      node.style.left = `${pos.left}px`;
      node.style.top = `${pos.top}px`;
      setMotionOriginFromRect(node, rect ?? fallback, pos);
      placeMenuHole(node);
    }
    document.body.appendChild(node);
    place();
    const observer = new ResizeObserver(place);
    observer.observe(node);
    const frame = requestAnimationFrame(() => {
      place();
      node.querySelector<HTMLButtonElement>('button[aria-label^="Insertar"]')?.focus({
        preventScroll: true,
      });
    });
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return {
      destroy() {
        cancelAnimationFrame(frame);
        observer.disconnect();
        window.removeEventListener('resize', place);
        window.removeEventListener('scroll', place, true);
        removeMenuHole(node);
        node.remove();
        queueMicrotask(() => {
          if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
        });
      },
    };
  }

  function onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      onclose();
    }
  }
</script>

<svelte:window onkeydown={onKey} />

<button
  type="button"
  tabindex="-1"
  aria-label="Cerrar selector de emojis"
  oncontextmenu={(event) => { event.preventDefault(); onclose(); }}
  use:teleport
  class="fixed inset-0 z-[65] cursor-default"
  onclick={onclose}
></button>
<div
  use:portal
  class="glass-menu fixed z-[70] flex w-80 flex-col
    gap-gutter-sm rounded-2xl p-gutter-md motion-popup"
  role="dialog"
  aria-label="Elegir emoji"
>
  <div class="flex items-center gap-gutter-xs" role="tablist" aria-label="Categorías de emojis">
    {#each CATEGORIES as category (category.id)}
      <button
        type="button"
        role="tab"
        aria-selected={active === category.id}
        aria-label={category.title}
        title={category.title}
        onclick={() => (active = category.id)}
        class="inline-flex h-8 flex-1 items-center justify-center rounded-full font-title
          text-title-md transition-colors duration-state-change focus-visible:outline-primary
          {active === category.id
            ? 'bg-secondary-container text-on-secondary-container shadow-sm'
            : 'text-on-surface-variant hover:bg-surface-container-high'}"
      >
        <Icon name={category.icon} class="h-[18px] w-[18px]" />
      </button>
    {/each}
  </div>
  <div class="grid grid-cols-8 gap-1">
    {#each current.emojis as emoji (emoji)}
      <button
        type="button"
        aria-label={`Insertar ${emoji}`}
        onclick={() => onpick(emoji)}
        class="inline-flex h-8 w-8 items-center justify-center rounded-lg text-title-lg
          hover:bg-surface-container-high focus-visible:bg-surface-container-high
          focus-visible:outline-primary"
      >{emoji}</button>
    {/each}
  </div>
</div>
