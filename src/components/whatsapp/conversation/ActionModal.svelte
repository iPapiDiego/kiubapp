<script lang="ts">
  import { indicatorDialog } from '../../../scripts/presentation-layer';
  import { onMount, tick } from 'svelte';
  import type { Snippet } from 'svelte';
  import { chatActions } from '../../../scripts/chat-actions.svelte';
  import { focusPanelComposer } from '../../../scripts/conversation-focus';

  interface Props {
    title: string;
    children: Snippet;
    buttons: Snippet;
    /** Raíz del panel: al cerrar, el foco vuelve a su cuadro y no al primero. */
    getRoot?: () => ParentNode | null;
  }
  let { title, children, buttons, getRoot }: Props = $props();

  let dialog = $state<HTMLDialogElement>();

  onMount(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog?.showModal();
    // El foco empieza en «Cancelar» o «Cerrar»: nada irreversible queda a un Intro.
    void tick().then(() => dialog?.querySelector<HTMLElement>('[data-autofocus]')?.focus());
    return () => {
      dialog?.close();
      if (before?.isConnected) before.focus({ preventScroll: true });
      else focusPanelComposer(getRoot);
    };
  });
</script>

<dialog
  {@attach indicatorDialog}
  bind:this={dialog}
  aria-labelledby="action-title"
  class="action-dialog glass-menu m-auto w-full flex-col gap-gutter-sm rounded-2xl p-gutter-lg text-on-surface"
  oncancel={(event) => { event.preventDefault(); chatActions.close(); }}
>
  <h2 id="action-title" class="font-label text-headline-sm text-on-surface">{title}</h2>
  <div class="flex min-h-0 flex-col gap-gutter-sm overflow-y-auto">{@render children()}</div>
  <div class="flex shrink-0 flex-wrap justify-end gap-gutter-sm">{@render buttons()}</div>
</dialog>

<style>
  .action-dialog[open] {
    display: flex;
    max-height: calc(100dvh - 2rem);
    max-width: min(28rem, calc(100vw - 2rem));
  }

  .action-dialog::backdrop {
    background: rgb(0 0 0 / 45%);
  }

  .action-dialog :global(h2) {
    font-size: calc(17px * var(--app-text-scale, 1));
    line-height: calc(24px * var(--app-text-scale, 1));
  }

  .action-dialog :global(:is(p, li, label, button, dt, dd)) {
    font-size: calc(14px * var(--app-text-scale, 1));
    line-height: calc(20px * var(--app-text-scale, 1));
  }
</style>
