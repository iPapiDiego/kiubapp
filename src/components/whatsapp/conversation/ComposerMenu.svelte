<script lang="ts">
  import { placeMenuHole, removeMenuHole } from '../../../scripts/menu-holes';
  import { onMount, tick } from 'svelte';
  import { SEND_KINDS } from '../../../scripts/conversation-media';
  import type { ComposerMenuKind } from '../../../scripts/composer-types';
  import { nextMenuIndex } from '../../../scripts/menu-navigation';
  import { MENU_ITEM_STATE, menuPointerFocus } from '../../../scripts/menu-navigation';
  import type { IconName } from '../../../lib/icons';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    busy: boolean;
    onpick: (kind: ComposerMenuKind) => void;
    onclose: (restoreFocus?: boolean) => void;
  }
  let { busy, onpick, onclose }: Props = $props();

  const KIND_ICON: Record<ComposerMenuKind, IconName> = {
    image: 'image',
    video: 'movie',
    document: 'description',
    audio: 'music_note',
    poll: 'check_box',
    location: 'location_on',
    contact: 'person',
  };

  const RICH_ITEMS: { kind: ComposerMenuKind; label: string }[] = [
    { kind: 'poll', label: 'Encuesta' },
    { kind: 'location', label: 'Ubicación' },
    { kind: 'contact', label: 'Contacto' },
  ];

  const ITEM = 'flex items-center gap-gutter-sm rounded-lg px-gutter-md py-gutter-sm text-left '
    + 'font-label text-label-lg text-on-surface disabled:cursor-default disabled:opacity-40 '
    + MENU_ITEM_STATE;

  let menuEl = $state<HTMLDivElement | null>(null);

  /** Saca el nodo del `form` con `backdrop-filter` para que el desenfoque del menú sea real. */
  function teleport(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  /** Coloca el menú por encima del ancla (el `form`), con posición fija al viewport. */
  function portal(node: HTMLElement, gap: number) {
    const anchor = node.parentElement;
    function place(): void {
      const rect = anchor?.getBoundingClientRect();
      const margin = 8;
      const maxLeft = Math.max(margin, window.innerWidth - node.offsetWidth - margin);
      const left = Math.min(Math.max(rect?.left ?? margin, margin), maxLeft);
      const naturalBottom = window.innerHeight - (rect?.top ?? window.innerHeight) + gap;
      const maxBottom = Math.max(margin, window.innerHeight - node.offsetHeight - margin);
      node.style.left = `${left}px`;
      node.style.bottom = `${Math.min(naturalBottom, maxBottom)}px`;
      placeMenuHole(node);
    }
    document.body.appendChild(node);
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return {
      destroy() {
        window.removeEventListener('resize', place);
        window.removeEventListener('scroll', place, true);
        removeMenuHole(node);
        node.remove();
      }
    };
  }

  function menuItems(): HTMLButtonElement[] {
    return menuEl
      ? [...menuEl.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')]
      : [];
  }

  function onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onclose(true);
      return;
    }
    if (event.key === 'Tab') {
      onclose(false);
      return;
    }
    const items = menuItems();
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = nextMenuIndex(event.key, current, items.length);
    if (next === null) return;
    event.preventDefault();
    items[next]?.focus({ preventScroll: true });
  }

  onMount(() => {
    void tick().then(() => {
      const items = menuItems();
      (items[0] ?? menuEl)?.focus({ preventScroll: true });
    });
  });
</script>

<svelte:window onkeydown={onKey} />

<button
  type="button"
  tabindex="-1"
  aria-label="Cerrar menú multimedia"
  oncontextmenu={(event) => { event.preventDefault(); onclose(false); }}
  use:teleport
  class="fixed inset-0 z-20 cursor-default"
  onclick={() => onclose(false)}
></button>
<div
  bind:this={menuEl}
  role="menu"
  aria-label="Enviar multimedia"
  tabindex="-1"
  use:portal={4}
  use:menuPointerFocus
  class="glass-menu fixed z-30 flex max-h-[min(24rem,calc(100vh-2rem))] w-44 flex-col gap-0.5 overflow-y-auto rounded-xl p-gutter-xs motion-popup origin-bottom-left"
>
  {#each SEND_KINDS as item (item.kind)}
    <button
      type="button"
      role="menuitem"
      disabled={busy}
      onclick={() => onpick(item.kind)}
      class={ITEM}
    >
      <Icon name={KIND_ICON[item.kind]} class="h-[18px] w-[18px] text-primary" />
      <span>{item.label}</span>
    </button>
  {/each}
  <div role="separator" class="mx-1 my-0.5 h-px shrink-0 bg-outline-variant/50"></div>
  {#each RICH_ITEMS as item (item.kind)}
    <button
      type="button"
      role="menuitem"
      disabled={busy}
      onclick={() => onpick(item.kind)}
      class={ITEM}
    >
      <Icon name={KIND_ICON[item.kind]} class="h-[18px] w-[18px] text-primary" />
      <span>{item.label}</span>
    </button>
  {/each}
</div>
