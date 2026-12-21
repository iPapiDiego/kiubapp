<script lang="ts">
  interface Props {
    onpick: (emoji: string) => void;
    onclose: () => void;
  }
  let { onpick, onclose }: Props = $props();

  const CATEGORIES = [
    {
      id: 'caras',
      label: '😀',
      title: 'Caras',
      emojis: ['😀', '😃', '😄', '😁', '😊', '🙂', '😉', '😍', '🥰', '😘', '😋', '😎',
        '🤩', '🤔', '😅', '😂', '🥹', '😢', '😭', '😡', '😮', '😴', '🤗', '🤭'],
    },
    {
      id: 'gestos',
      label: '👍',
      title: 'Gestos',
      emojis: ['👍', '👎', '👌', '✌️', '🤞', '🙏', '👏', '🙌', '💪', '❤️', '🧡', '💛',
        '💚', '💙', '💜', '🖤', '🔥', '✨', '🎉', '🎁', '💯', '✅', '❌', '👀'],
    },
    {
      id: 'objetos',
      label: '📷',
      title: 'Objetos',
      emojis: ['📷', '🎤', '📄', '📎', '📌', '📅', '⏰', '☕', '🍕', '🍰', '🎂', '⚽',
        '🚗', '✈️', '🏖️', '🌊', '🌞', '🌙', '⭐', '💡', '💻', '📱', '🎧', '📚'],
    },
    {
      id: 'simbolos',
      label: '❤️',
      title: 'Símbolos',
      emojis: ['❤️', '💔', '💕', '💫', '💥', '❗', '❓', '⚠️', '♻️', '🔔', '🔒', '🔑',
        '⏳', '▶️', '⏸️', '✔️', '➡️', '⬅️', '⬆️', '⬇️'],
    },
  ] as const;

  let active = $state<(typeof CATEGORIES)[number]['id']>('caras');
  const current = $derived(CATEGORIES.find((item) => item.id === active) ?? CATEGORIES[0]);

  /** Saca el nodo del `form` con `backdrop-filter` para que el desenfoque del panel sea real. */
  function teleport(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  /** Coloca el panel por encima del ancla (el `form`), con posición fija al viewport. */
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
  aria-label="Cerrar selector de emojis"
  use:teleport
  class="fixed inset-0 z-20 cursor-default"
  onclick={onclose}
></button>
<div
  use:portal={8}
  class="glass-menu fixed z-30 flex w-80 flex-col
    gap-gutter-sm rounded-2xl p-gutter-md"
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
      >{category.label}</button>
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
