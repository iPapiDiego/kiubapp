<script lang="ts">
  import { onDestroy } from 'svelte';
  import Icon from '../../ui/Icon.svelte';
  import {
    UNDO_BUTTON_LABEL, onUndoChange, pendingUndo, undoSend, undoSendLabel,
  } from '../../../scripts/undo-send';

  let { jid, onreserve }: { jid: string; onreserve?: (height: number) => void } = $props();
  let seconds = $state<number | null>(null);
  let boxHeight = $state(0);
  let barEl = $state<HTMLDivElement | null>(null);
  let reported = 0;

  // Solo se escribe `seconds`; la suscripción avisa en cada segundo del plazo.
  $effect(() => {
    const current = jid;
    const read = (): void => { seconds = pendingUndo(current)?.seconds ?? null; };
    read();
    return onUndoChange(read);
  });

  // La lista reserva justo el alto de la barra mientras existe, ya desde el primer cuadro.
  $effect(() => {
    const next = seconds === null ? 0 : (barEl?.clientHeight || boxHeight);
    if (next === reported) return;
    reported = next;
    onreserve?.(next);
  });

  onDestroy(() => {
    if (reported !== 0) onreserve?.(0);
  });
</script>

<div
  bind:this={barEl}
  bind:clientHeight={boxHeight}
  class="pointer-events-none absolute inset-x-0 bottom-full z-30 flex justify-center px-gutter-lg
    {seconds !== null ? 'pb-gutter-xs' : ''}"
>
  {#if seconds !== null}
    <div
      class="glass-float pointer-events-auto flex items-center gap-gutter-sm rounded-full py-1 pl-gutter-md pr-1"
    >
      <Icon name="schedule" class="h-4 w-4 shrink-0 text-primary" />
      <span class="sr-only" role="status">Mensaje pendiente. Puedes deshacer el envío.</span>
      <span
        aria-hidden="true"
        class="whitespace-nowrap font-body text-body-sm tabular-nums text-on-surface"
      >{undoSendLabel(seconds)}</span>
      <button
        type="button"
        title="Deshacer envío"
        onclick={() => undoSend(jid)}
        class="inline-flex min-h-9 shrink-0 items-center justify-center whitespace-nowrap
          rounded-full bg-primary px-gutter-md font-label text-label-md text-on-primary
          shadow-sm transition-opacity duration-state-change motion-reduce:transition-none
          hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2
          focus-visible:outline-primary"
      >{UNDO_BUTTON_LABEL}</button>
    </div>
  {/if}
</div>
