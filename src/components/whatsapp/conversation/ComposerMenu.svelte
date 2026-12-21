<script lang="ts">
  import { SEND_KINDS, type SendKind } from '../../../scripts/conversation-media';
  import type { IconName } from '../../../lib/icons';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    busy: boolean;
    onpick: (kind: SendKind) => void;
    onclose: () => void;
  }
  let { busy, onpick, onclose }: Props = $props();

  const KIND_ICON: Record<SendKind, IconName> = {
    image: 'image',
    video: 'movie',
    document: 'description',
    audio: 'music_note',
  };

  const ITEM = 'flex items-center gap-gutter-sm rounded-lg px-gutter-md py-gutter-sm text-left '
    + 'font-label text-label-lg text-on-surface hover:bg-surface-container-high '
    + 'focus-visible:bg-surface-container-high focus-visible:outline-primary '
    + 'disabled:cursor-default disabled:opacity-40';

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
    }
    document.body.appendChild(node);
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return {
      destroy() {
        window.removeEventListener('resize', place);
        window.removeEventListener('scroll', place, true);
        node.remove();
      },
    };
  }

  function onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') onclose();
  }
</script>

<svelte:window onkeydown={onKey} />

<button
  type="button"
  tabindex="-1"
  aria-label="Cerrar menú multimedia"
  use:teleport
  class="fixed inset-0 z-20 cursor-default"
  onclick={onclose}
></button>
<div
  role="menu"
  aria-label="Enviar multimedia"
  use:portal={4}
  class="glass-menu fixed z-30 flex w-44 flex-col gap-0.5 rounded-xl p-gutter-xs"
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
</div>
