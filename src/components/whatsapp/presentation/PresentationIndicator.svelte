<script lang="ts">
  import { onMount } from 'svelte';
  import { presentationSnapshot, subscribePresentation } from '../../../scripts/presentation-store';
  import {
    focusInsideDialog,
    placeIndicator,
    setIndicatorRelease,
    topOpenDialog,
  } from '../../../scripts/presentation-layer';
  import type { PresentationSnapshot } from '../../../types/presentation';

  interface Props {
    /** Apaga el modo; si Rust falla, sigue activo y muestra el motivo. */
    onoff: () => void | Promise<unknown>;
  }

  let { onoff }: Props = $props();
  let snapshot = $state<PresentationSnapshot>(presentationSnapshot());

  onMount(() =>
    subscribePresentation((next) => {
      snapshot = next;
    }),
  );

  function isDialog(target: Node): target is HTMLDialogElement {
    return target instanceof Element && target.tagName === 'DIALOG';
  }

  /**
   * La franja se lleva dentro del `<dialog>` modal superior mientras está
   * abierto: fuera queda inerte y el clic cae en el fondo del diálogo. Al
   * cerrarse vuelve a su host con el popover en la capa superior.
   * Solo escucha el atributo `open` de los `<dialog>`; no observa el cuerpo ni
   * mide nada. Si el navegador no soporta popover sigue fijo en su posición.
   */
  function topLayer(node: HTMLElement): () => void {
    const host = node.parentElement ?? document.body;
    const openDialogs: HTMLDialogElement[] = [];
    const initial = topOpenDialog(document);
    if (initial) openDialogs.push(initial);
    const activeDialog = (): HTMLDialogElement | null => {
      for (let i = openDialogs.length - 1; i >= 0; i -= 1) {
        const dialog = openDialogs[i];
        if (!dialog || !dialog.isConnected || !dialog.open) openDialogs.splice(i, 1);
      }
      return openDialogs[openDialogs.length - 1] ?? null;
    };
    let heldDialog: HTMLDialogElement | null = initial;
    const sync = (): void => {
      const dialog = activeDialog();
      heldDialog = dialog;
      placeIndicator(node, host, dialog);
    };
    const release = (dialog: Element): void => {
      const index = openDialogs.indexOf(dialog as HTMLDialogElement);
      if (index >= 0) openDialogs.splice(index, 1);
      if (node.parentElement === dialog || heldDialog === dialog) sync();
    };
    setIndicatorRelease(release);
    sync();
    const observer = typeof MutationObserver === 'function'
      ? new MutationObserver((records) => {
          let changed = false;
          for (const record of records) {
            if (
              record.type === 'attributes'
              && record.attributeName === 'open'
              && isDialog(record.target)
            ) {
              const existing = openDialogs.indexOf(record.target);
              if (existing >= 0) openDialogs.splice(existing, 1);
              if (record.target.open && record.target.isConnected) {
                openDialogs.push(record.target);
              }
              changed = true;
            }
          }
          if (changed) sync();
        })
      : null;
    observer?.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    return () => {
      observer?.disconnect();
      setIndicatorRelease(null);
      const active = document.activeElement;
      const inside = active !== null && node.contains(active);
      if (heldDialog && (inside || active === null || active === document.body)) {
        focusInsideDialog(heldDialog, node);
      }
      try {
        if (node.hasAttribute('popover') && node.matches(':popover-open')) node.hidePopover();
      } catch {
        // Ya no está abierto.
      }
    };
  }
</script>

{#if snapshot.active}
  <div
    popover="manual"
    {@attach topLayer}
    class="presentation-shell fixed inset-0 z-[70] m-0 h-auto w-auto max-h-none max-w-none
      overflow-visible border-0 bg-transparent p-0 text-on-surface"
    data-presentation-indicator
  >
    <div
      class="presentation-strip flex items-center justify-center gap-gutter-sm px-gutter-md
        text-on-surface"
      role="region"
      aria-label="Modo presentación activo"
    >
      <span
        class="inline-block h-2.5 w-2.5 shrink-0 rounded-full bg-primary"
        aria-hidden="true"
      ></span>
      <span class="presentation-strip-label shrink-0 font-label text-label-md text-on-surface">
        Modo presentación
      </span>
      <button
        type="button"
        onclick={() => void onoff()}
        disabled={snapshot.pending}
        aria-label="Apagar modo presentación"
        class="pointer-events-auto inline-flex h-6 shrink-0 items-center rounded-full border
          border-glass-specular/80 bg-primary px-3 font-label text-label-md text-on-primary
          shadow-sm transition-opacity hover:opacity-95 focus-visible:outline-2
          focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
      >
        Apagar
      </button>
      <span class="sr-only" role="status" aria-live="polite">Modo presentación activo</span>
    </div>
    {#if snapshot.error}
      <p role="alert" class="presentation-strip-error">{snapshot.error}</p>
    {/if}
  </div>
{/if}
