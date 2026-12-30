<script lang="ts">
  import { untrack } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { copyTextFor } from '../../../scripts/conversation-media';
  import { placeAtPoint, placeNearAnchor } from '../../../scripts/floating-placement';
  import { setMotionOrigin, setMotionOriginFromRect } from '../../../scripts/message-motion';
  import {
    MENU_ITEM_ICON, MENU_ITEM_ICON_DANGER, MENU_ITEM_STATE, menuPointerFocus, nextMenuIndex,
  } from '../../../scripts/menu-navigation';
  import { placeMenuHole, removeMenuHole } from '../../../scripts/menu-holes';
  import { detectPlatform } from '../../../lib/platform';
  import { chatActions } from '../../../scripts/chat-actions.svelte';
  import { runExtraAction } from '../../../scripts/message-actions';
  import type { MenuAnchor } from '../../../scripts/message-menu';
  import { extendedMenuGroups, type AnyMenuAction } from '../../../scripts/message-menu-extra';
  import Icon from '../../ui/Icon.svelte';
  import QuickReactions from './QuickReactions.svelte';

  interface Props {
    open: boolean;
    anchor: MenuAnchor | null;
    align?: 'start' | 'end';
    message: Message;
    group?: Message[];
    /** Foto pulsada dentro de una cuadrícula. */
    targetId?: string | null;
    onclose: () => void;
    onview: () => void;
    onreply: (message: Message) => void;
    onreact: (emoji: string) => void;
    onstar: (message: Message) => void;
    onsave: (message: Message) => Promise<boolean> | boolean;
    onopenpicker?: () => void;
    readOnly?: boolean;
  }
  let {
    open,
    anchor,
    align = 'start',
    message,
    group,
    targetId = null,
    onclose,
    onview,
    onreply,
    onreact,
    onstar,
    onsave,
    onopenpicker,
    readOnly = false,
  }: Props = $props();

  const ITEM = 'group flex w-full items-center gap-gutter-sm rounded-lg px-gutter-md py-gutter-sm '
    + 'disabled:opacity-50 text-left font-label text-label-lg ' + MENU_ITEM_STATE;
  /** Tiempo que se ve «Copiado» antes de cerrar el menú. */
  const COPIED_MS = 700;

  let reactOpen = $state(false);
  let copied = $state(false);
  let copyFailed = $state(false);
  let menuEl = $state<HTMLElement | null>(null);

  const platform = detectPlatform();
  /** Permiso de fijar ya sabido al abrir; `null` si aún se estaba consultando. */
  let pinAtOpen = $state<boolean | null>(null);

  // Los permisos del grupo se piden al abrir el menú, nunca antes.
  $effect.pre(() => {
    if (!open || readOnly) return;
    const jid = message.chat_jid;
    untrack(() => {
      void chatActions.loadPermissions(jid);
      pinAtOpen = chatActions.permissionsPending(jid) ? null : chatActions.permissions.can_pin;
    });
  });

  // La hora se toma al abrir: fuera de plazo la acción no aparece.
  const groups = $derived(extendedMenuGroups(message, {
    readOnly,
    platform,
    chat: open ? {
      canPin: pinAtOpen ?? (!chatActions.permissionsPending(message.chat_jid) && chatActions.permissions.can_pin),
      pinReserved: pinAtOpen === null,
      pinnedId: chatActions.pinnedId,
      now: Date.now() / 1000,
    } : undefined,
  }));

  $effect(() => {
    if (!open) {
      reactOpen = false;
      copied = false;
      copyFailed = false;
    }
  });

  /** Saca el nodo del contenedor con `backdrop-filter` para que el menú flote de verdad. */
  function teleport(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  interface PortalParams {
    anchor: MenuAnchor;
    align: 'start' | 'end';
  }

  /** Mide el menú ya montado en `body` y lo coloca con posición fija sin salirse. */
  function portal(node: HTMLElement, initial: PortalParams) {
    let params = initial;
    function place(): void {
      const bounds = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
      const size = { width: node.offsetWidth, height: node.offsetHeight };
      const pos = params.anchor.kind === 'point'
        ? placeAtPoint(params.anchor, size, bounds)
        : placeNearAnchor(params.anchor.rect, size, bounds, { align: params.align, gap: 6 });
      node.style.left = `${pos.left}px`;
      node.style.top = `${pos.top}px`;
      if (params.anchor.kind === 'point') {
        setMotionOrigin(node, params.anchor.x, params.anchor.y, pos);
      } else {
        setMotionOriginFromRect(node, params.anchor.rect, pos, params.align);
      }
      placeMenuHole(node);
    }
    document.body.appendChild(node);
    place();
    const observer = new ResizeObserver(place);
    observer.observe(node);
    window.addEventListener('resize', place);
    return {
      update(next: PortalParams) {
        params = next;
        place();
      },
      destroy() {
        observer.disconnect();
        window.removeEventListener('resize', place);
        removeMenuHole(node);
        node.remove();
      },
    };
  }

  function focusables(): HTMLButtonElement[] {
    if (!menuEl) return [];
    return Array.from(menuEl.querySelectorAll<HTMLButtonElement>('button:not([disabled])'));
  }

  $effect(() => {
    if (!open || !menuEl) return;
    const frame = requestAnimationFrame(() => {
      if (!open || !menuEl) return;
      focusables()[0]?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  });

  $effect(() => {
    if (!open) return;
    const onScroll = (event: Event): void => {
      if (menuEl && event.target instanceof Node && menuEl.contains(event.target)) return;
      onclose();
    };
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  });

  function onMenuKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onclose();
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      onclose();
      return;
    }
    const items = focusables();
    if (items.length === 0) return;
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = nextMenuIndex(event.key, current, items.length);
    if (next === null) return;
    event.preventDefault();
    items[next]?.focus({ preventScroll: true });
  }

  async function copyText(): Promise<void> {
    const text = copyTextFor(message);
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
      copyFailed = false;
      setTimeout(() => { if (open && copied) onclose(); }, COPIED_MS);
    } catch {
      copied = false;
      copyFailed = true;
    }
  }

  function run(action: AnyMenuAction): void {
    switch (action.id) {
      case 'view':
        onclose();
        onview();
        break;
      case 'reply':
        onreply(message);
        onclose();
        break;
      case 'react':
        reactOpen = !reactOpen;
        break;
      case 'star':
        onstar(message);
        onclose();
        break;
      case 'copy':
        void copyText();
        break;
      case 'save':
        onclose();
        void onsave(message);
        break;
      default:
        onclose();
        runExtraAction(action.id, { message, group, targetId, anchor });
    }
  }

  function pickQuick(emoji: string): void {
    onreact(emoji);
    onclose();
  }
</script>

{#if open && anchor && groups.length > 0}
  <button
    type="button"
    tabindex="-1"
    aria-label="Cerrar menú del mensaje"
    oncontextmenu={(event) => { event.preventDefault(); onclose(); }}
    use:teleport
    class="fixed inset-0 z-[45] cursor-default"
    onclick={onclose}
  ></button>
  <div
    bind:this={menuEl}
    use:portal={{ anchor, align }}
    use:menuPointerFocus
    role="menu"
    aria-label="Opciones del mensaje"
    tabindex="-1"
    onkeydown={onMenuKey}
    class="message-menu glass-menu fixed z-50 flex w-64 flex-col gap-0.5 overflow-y-auto rounded-xl p-gutter-xs motion-popup"
  >
    {#each groups as group, groupIndex (group.group)}
      {#if groupIndex > 0}
        <div role="separator" class="mx-gutter-xs my-0.5 h-px bg-outline/25"></div>
      {/if}
      {#each group.actions as action (action.id)}
        {#if action.id === 'react'}
          <button
            type="button"
            role="menuitem"
            aria-expanded={reactOpen}
            class="{ITEM} text-on-surface"
            onclick={() => run(action)}
          >
            <Icon name={action.icon} class={MENU_ITEM_ICON} />
            <span>{action.label}</span>
          </button>
          {#if reactOpen}
            <div
              role="group"
              aria-label="Reacciones rápidas"
              class="flex items-center px-gutter-xs pb-gutter-xs"
            >
              <QuickReactions
                reactions={message.reactions}
                onpick={pickQuick}
                onmore={() => onopenpicker?.()}
              />
            </div>
          {/if}
        {:else}
          <button
            type="button"
            role="menuitem"
            class="{ITEM} {action.id === 'delete' ? 'text-error' : 'text-on-surface'}"
            disabled={action.disabled}
            onclick={() => run(action)}
          >
            <Icon
              name={action.id === 'copy' && copied ? 'check' : action.icon}
              class={action.id === 'delete' ? MENU_ITEM_ICON_DANGER : MENU_ITEM_ICON}
            />
            {#if action.id === 'copy' && copyFailed}
              <span role="alert" class="text-error">No se pudo copiar</span>
            {:else}
              <span>{action.id === 'copy' && copied ? 'Copiado' : action.label}</span>
            {/if}
          </button>
        {/if}
      {/each}
    {/each}
  </div>
{/if}

<style>
  /* Con texto muy grande y ventanas bajas el menú se desplaza por dentro. */
  .message-menu {
    max-height: calc(100dvh - 1rem);
  }

  .message-menu > :global(*) {
    flex-shrink: 0;
  }
</style>
