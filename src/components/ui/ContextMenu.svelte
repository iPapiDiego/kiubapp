<script lang="ts">
  import { tick } from 'svelte';
  import { placeSubmenu, type ContextMenuItem } from '../../scripts/context-menu';
  import { placeAtPoint } from '../../scripts/floating-placement';
  import {
    MENU_ITEM_ICON, MENU_ITEM_ICON_DANGER, MENU_ITEM_STATE, menuPointerFocus, nextMenuIndex,
  } from '../../scripts/menu-navigation';
  import { placeMenuHole, removeMenuHole } from '../../scripts/menu-holes';
  import { setMotionOrigin } from '../../scripts/message-motion';
  import Icon from './Icon.svelte';

  interface Props {
    open: boolean;
    x: number;
    y: number;
    items: ContextMenuItem[];
    label: string;
    onclose: () => void;
  }
  let { open, x, y, items, label, onclose }: Props = $props();

  const MENU = 'glass-menu fixed z-50 flex w-56 select-none flex-col gap-0.5 rounded-xl p-gutter-xs motion-popup';
  const ITEM = 'group flex min-h-9 w-full items-center gap-gutter-sm rounded-lg px-gutter-md py-gutter-sm '
    + 'text-left font-label text-label-lg disabled:cursor-default disabled:opacity-50 '
    + MENU_ITEM_STATE;
  /** Margen para cruzar en diagonal hacia el submenú sin que se cierre. */
  const SUBMENU_GRACE_MS = 300;

  let menuEl = $state<HTMLElement | null>(null);
  let subEl = $state<HTMLElement | null>(null);
  let openId = $state<string | null>(null);
  let subAnchor = $state<HTMLElement | null>(null);
  let opener: HTMLElement | null = null;
  let graceTimer: ReturnType<typeof setTimeout> | undefined;

  const keepSubmenu = (): void => clearTimeout(graceTimer);

  const submenu = $derived(items.find((item) => item.id === openId && !item.disabled) ?? null);

  function teleport(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  function bounds() {
    return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  }

  function rootMenu(node: HTMLElement, point: { x: number; y: number }) {
    function place(at: { x: number; y: number }): void {
      const size = { width: node.offsetWidth, height: node.offsetHeight };
      const pos = placeAtPoint(at, size, bounds());
      node.style.left = `${pos.left}px`;
      node.style.top = `${pos.top}px`;
      setMotionOrigin(node, at.x, at.y, pos);
      placeMenuHole(node);
    }
    document.body.appendChild(node);
    place(point);
    return { update: place, destroy: () => { removeMenuHole(node); node.remove(); } };
  }

  function childMenu(node: HTMLElement, anchor: HTMLElement) {
    function place(element: HTMLElement): void {
      const rect = element.getBoundingClientRect();
      const size = { width: node.offsetWidth, height: node.offsetHeight };
      const pos = placeSubmenu(rect, size, bounds());
      node.style.left = `${pos.left}px`;
      node.style.top = `${pos.top}px`;
      setMotionOrigin(node, pos.left < rect.left ? rect.left : rect.right, rect.top, pos);
      placeMenuHole(node);
    }
    document.body.appendChild(node);
    place(anchor);
    return { update: place, destroy: () => { removeMenuHole(node); node.remove(); } };
  }

  function enabled(root: HTMLElement | null): HTMLButtonElement[] {
    return root
      ? Array.from(root.querySelectorAll<HTMLButtonElement>('button:not([disabled])'))
      : [];
  }

  function close(): void {
    keepSubmenu();
    const target = opener;
    opener = null;
    if (target?.isConnected) target.focus({ preventScroll: true });
    onclose();
  }

  async function showChildren(item: ContextMenuItem, anchor: HTMLElement, focus: boolean) {
    subAnchor = anchor;
    openId = item.id;
    if (!focus) return;
    await tick();
    enabled(subEl)[0]?.focus({ preventScroll: true });
  }

  function hideChildren(focusParent: boolean): void {
    openId = null;
    if (focusParent) subAnchor?.focus({ preventScroll: true });
  }

  function activate(item: ContextMenuItem, event: MouseEvent): void {
    if (item.children) {
      void showChildren(item, event.currentTarget as HTMLElement, true);
      return;
    }
    close();
    item.onselect?.();
  }

  function hover(item: ContextMenuItem, event: PointerEvent): void {
    keepSubmenu();
    const anchor = event.currentTarget as HTMLElement;
    const apply = (): void => {
      if (item.children && !item.disabled) void showChildren(item, anchor, false);
      else openId = null;
    };
    if (openId === null || openId === item.id) apply();
    else graceTimer = setTimeout(apply, SUBMENU_GRACE_MS);
  }

  function onKey(event: KeyboardEvent): void {
    keepSubmenu();
    const inChild = Boolean(subEl?.contains(event.target as Node));
    if (event.key === 'Escape' || (event.key === 'ArrowLeft' && inChild)) {
      event.preventDefault();
      event.stopPropagation();
      if (inChild) hideChildren(true);
      else close();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      close();
      return;
    }
    const buttons = enabled(inChild ? subEl : menuEl);
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowRight' && !inChild) {
      const id = buttons[current]?.dataset.itemId;
      const item = items.find((entry) => entry.id === id);
      if (item?.children) {
        event.preventDefault();
        void showChildren(item, buttons[current], true);
      }
      return;
    }
    const next = nextMenuIndex(event.key, current, buttons.length);
    if (next === null) return;
    event.preventDefault();
    if (!inChild) openId = null;
    buttons[next]?.focus({ preventScroll: true });
  }

  $effect(() => {
    if (!open) {
      keepSubmenu();
      openId = null;
      return;
    }
    if (!menuEl) return;
    const active = document.activeElement;
    if (active instanceof HTMLElement && !menuEl.contains(active)) opener = active;
    const frame = requestAnimationFrame(() => {
      (enabled(menuEl)[0] ?? menuEl)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  });

  $effect(() => {
    if (!open) return;
    const onScroll = (event: Event): void => {
      const node = event.target;
      if (node instanceof Node && (menuEl?.contains(node) || subEl?.contains(node))) return;
      onclose();
    };
    const onResize = (): void => onclose();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('shell-lock-changed', onResize);
    return () => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('shell-lock-changed', onResize);
    };
  });
</script>

{#snippet entry(item: ContextMenuItem, root: boolean)}
  <button
    type="button"
    role="menuitem"
    data-item-id={item.id}
    disabled={item.disabled}
    aria-haspopup={item.children ? 'menu' : undefined}
    aria-expanded={item.children ? openId === item.id : undefined}
    class="{ITEM} {item.danger ? 'text-error' : 'text-on-surface'}"
    onclick={(event) => activate(item, event)}
    onpointerenter={(event) => { if (root) hover(item, event); }}
  >
    {#if item.icon}
      <Icon name={item.icon} class={item.danger ? MENU_ITEM_ICON_DANGER : MENU_ITEM_ICON} />
    {/if}
    <span class="min-w-0 flex-1 truncate">{item.label}</span>
    {#if item.children}
      <Icon name="chevron_right" class={MENU_ITEM_ICON} />
    {/if}
  </button>
{/snippet}

{#if open && items.length > 0}
  <button
    type="button"
    tabindex="-1"
    aria-label="Cerrar menú"
    use:teleport
    class="fixed inset-0 z-[45] cursor-default"
    onclick={close}
    oncontextmenu={close}
  ></button>
  <div
    bind:this={menuEl}
    use:rootMenu={{ x, y }}
    use:menuPointerFocus
    role="menu"
    aria-label={label}
    tabindex="-1"
    onkeydown={onKey}
    class={MENU}
  >
    {#each items as item (item.id)}
      {@render entry(item, true)}
    {/each}
  </div>
  {#if submenu?.children && subAnchor}
    <div
      bind:this={subEl}
      use:childMenu={subAnchor}
      use:menuPointerFocus
      onpointerenter={keepSubmenu}
      role="menu"
      aria-label={submenu.label}
      tabindex="-1"
      onkeydown={onKey}
      class={MENU}
    >
      {#each submenu.children as child (child.id)}
        {@render entry(child, false)}
      {/each}
    </div>
  {/if}
{/if}
