<script lang="ts">
  import {
    clearDnd, dndStatus, dndUntil, fromClock, toClock, type DndPreset,
  } from '../../../scripts/notification-details';
  import { detailsStore } from '../../../scripts/notification-details-store.svelte';
  import type { DndSchedule } from '../../../types/notifications';

  const PRESETS: Array<[DndPreset, string]> = [['1h', '1 hora'], ['8h', '8 horas'], ['tomorrow', 'Hasta mañana']];
  const BUTTON = 'min-h-11 rounded-lg border border-outline-variant px-4 py-2 text-label-lg text-on-surface '
    + 'hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2 '
    + 'focus-visible:outline-primary';
  const TIME = 'min-h-11 rounded-lg border border-outline-variant bg-surface-container px-gutter-sm '
    + 'text-label-lg text-on-surface focus-visible:outline-2 focus-visible:outline-primary';

  let now = $state(new Date());
  const details = $derived(detailsStore.view?.details);
  const status = $derived(details ? dndStatus(details, now) : null);

  $effect(() => {
    const timer = setInterval(() => { now = new Date(); }, 30_000);
    return () => clearInterval(timer);
  });

  function setSchedule(schedule: DndSchedule | null): void {
    now = new Date();
    if (details) void detailsStore.save({ ...details, dndSchedule: schedule });
  }

  function setEdge(edge: keyof DndSchedule, value: string): void {
    const minutes = fromClock(value);
    const current = details?.dndSchedule;
    if (minutes === null || !current) return;
    const next = { ...current, [edge]: minutes };
    if (next.from !== next.to) setSchedule(next);
  }
</script>

{#if details}
  <section class="glass-card flex flex-col gap-gutter-md rounded-2xl p-gutter-lg" aria-labelledby="dnd-title">
    <div>
      <h3 id="dnd-title" class="font-title text-title-lg text-on-surface">No molestar</h3>
      <p class="text-body-sm text-on-surface-variant" role="status">
        {status ?? 'Desactivado: se avisa con normalidad'}
      </p>
    </div>
    <div class="flex flex-wrap gap-gutter-sm">
      {#each PRESETS as [preset, label] (preset)}
        <button type="button" class={BUTTON}
          onclick={() => { now = new Date(); void detailsStore.save({ ...details, dndUntil: dndUntil(preset, now) }); }}>
          {label}
        </button>
      {/each}
      {#if status}
        <button type="button" class="{BUTTON} bg-secondary-container"
          onclick={() => void detailsStore.save(clearDnd(details, new Date()))}>Quitar</button>
      {/if}
    </div>
    <label class="flex min-h-11 items-center gap-gutter-sm text-body-md text-on-surface">
      <input type="checkbox" class="h-5 w-5 accent-primary" checked={details.dndSchedule !== null}
        onchange={(e) => setSchedule(e.currentTarget.checked ? { from: 23 * 60, to: 7 * 60 } : null)} />
      Horario diario
    </label>
    {#if details.dndSchedule}
      <div class="flex flex-wrap items-center gap-gutter-md">
        <label class="flex items-center gap-gutter-sm text-body-md text-on-surface">
          Desde
          <input type="time" class={TIME} value={toClock(details.dndSchedule.from)}
            onchange={(e) => setEdge('from', e.currentTarget.value)} />
        </label>
        <label class="flex items-center gap-gutter-sm text-body-md text-on-surface">
          Hasta
          <input type="time" class={TIME} value={toClock(details.dndSchedule.to)}
            onchange={(e) => setEdge('to', e.currentTarget.value)} />
        </label>
      </div>
    {/if}
  </section>
{/if}
