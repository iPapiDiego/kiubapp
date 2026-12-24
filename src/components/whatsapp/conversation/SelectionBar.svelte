<script lang="ts">
  import { onMount, tick } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { canDeleteForMe } from '../../../scripts/action-rules';
  import { chatActions } from '../../../scripts/chat-actions.svelte';
  import { announce, forwarding } from '../../../scripts/forward.svelte';
  import { canForward } from '../../../scripts/forward-logic';
  import { messageSelection } from '../../../scripts/message-selection.svelte';
  import { MAX_SELECTED, selectedInOrder, selectionText } from '../../../scripts/selection-logic';
  import Icon from '../../ui/Icon.svelte';

  interface Props { readOnly: boolean; onstar: (message: Message) => void }
  let { readOnly, onstar }: Props = $props();

  const BUTTON = 'inline-flex min-h-10 items-center gap-gutter-xs rounded-full px-gutter-md font-label '
    + 'text-label-md text-on-surface transition-colors duration-state-change hover:bg-surface-container-high '
    + 'focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50';

  let cancel = $state<HTMLButtonElement>();
  const count = $derived(messageSelection.count);
  const chosen = $derived(selectedInOrder(messageSelection.items));
  const forwardable = $derived(chosen.some(canForward));
  const unstarred = $derived(chosen.filter((message) => !message.starred && message.status !== 'failed' && message.status !== 'pending'));
  const deletable = $derived(chosen.some(canDeleteForMe));
  const text = $derived(selectionText(messageSelection.items));

  function leave(): void {
    messageSelection.clear();
    void tick().then(() => document.querySelector<HTMLElement>('.composer-input')?.focus());
  }

  function forward(): void {
    forwarding.open(chosen);
  }

  function star(): void {
    for (const message of unstarred) onstar(message);
    leave();
  }

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      announce(count === 1 ? 'Texto copiado' : 'Mensajes copiados');
      leave();
    } catch {
      announce('No se pudo copiar.', true);
    }
  }

  function onKey(event: KeyboardEvent): void {
    // El selector de reenvío se cierra antes que la selección.
    if (event.key !== 'Escape' || event.defaultPrevented || document.querySelector('dialog[open]')) return;
    event.preventDefault();
    event.stopPropagation();
    leave();
  }

  onMount(() => {
    window.addEventListener('keydown', onKey, true);
    void tick().then(() => {
      const marked = document.querySelector<HTMLElement>('[data-select-row][aria-checked="true"]');
      (marked ?? cancel)?.focus({ preventScroll: true });
    });
    return () => window.removeEventListener('keydown', onKey, true);
  });
</script>

<div
  role="toolbar"
  aria-label="Mensajes seleccionados"
  class="selection-bar glass-float z-20 mx-gutter-lg mb-gutter-sm flex flex-wrap items-center gap-gutter-xs
    rounded-3xl px-gutter-sm py-gutter-xs"
>
  <button bind:this={cancel} type="button" class={BUTTON} aria-label="Salir de la selección" title="Salir (Esc)" onclick={leave}>
    <Icon name="close" class="h-5 w-5" />
  </button>
  <p class="min-w-0 flex-1 font-label text-label-md text-on-surface" role="status" aria-live="polite">
    {count === 1 ? '1 seleccionado' : `${count} seleccionados`}
    {#if messageSelection.full}<span class="text-error"> · Máximo {MAX_SELECTED}</span>{/if}
  </p>
  <button type="button" class={BUTTON} disabled={!forwardable} onclick={forward}>
    <Icon name="forward" class="h-5 w-5 text-primary" /><span>Reenviar</span>
  </button>
  {#if !readOnly}
    <button type="button" class={BUTTON} disabled={unstarred.length === 0} onclick={star}>
      <Icon name="star" class="h-5 w-5 text-primary" /><span>Destacar</span>
    </button>
  {/if}
  <button type="button" class={BUTTON} disabled={!text} onclick={() => void copy()}>
    <Icon name="content_copy" class="h-5 w-5 text-primary" /><span>Copiar texto</span>
  </button>
  {#if !readOnly}
    <button type="button" class={BUTTON} disabled={!deletable}
      onclick={() => chatActions.open({ type: 'delete', messages: chosen })}>
      <Icon name="delete" class="h-5 w-5 text-error" /><span>Eliminar</span>
    </button>
  {/if}
</div>

<style>
  .selection-bar p,
  .selection-bar button {
    font-size: calc(13px * var(--app-text-scale, 1));
    line-height: calc(18px * var(--app-text-scale, 1));
  }
</style>
