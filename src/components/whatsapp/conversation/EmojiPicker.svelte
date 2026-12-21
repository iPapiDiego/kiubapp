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
</script>

<button
  type="button"
  tabindex="-1"
  aria-label="Cerrar selector de emojis"
  class="fixed inset-0 z-20 cursor-default"
  onclick={onclose}
></button>
<div
  class="absolute bottom-full left-0 z-30 mb-gutter-sm flex w-80 flex-col gap-gutter-sm rounded-2xl
    border border-glass-specular/90 bg-surface-container-lowest/90 p-gutter-md shadow-lg
    backdrop-blur-xl"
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
          text-title-md transition-colors duration-state-change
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
          hover:bg-surface-container-high"
      >{emoji}</button>
    {/each}
  </div>
</div>
