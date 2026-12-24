<script lang="ts">
  import { onMount } from 'svelte';
  import { clearDnd, dndStatus } from '../../scripts/notification-details';
  import { detailsStore } from '../../scripts/notification-details-store.svelte';

  let now = $state(new Date());
  const details = $derived(detailsStore.view?.details);
  const status = $derived(details ? dndStatus(details, now) : null);

  onMount(() => {
    detailsStore.load();
    // Solo vigila el reloj para mostrar u ocultar la franja del horario.
    const timer = setInterval(() => { now = new Date(); }, 30_000);
    return () => clearInterval(timer);
  });
  $effect(() => {
    void details;
    now = new Date();
  });
</script>

{#if status && details}
  <button type="button" title="Quitar No molestar"
    class="flex min-h-11 w-full items-center justify-between gap-gutter-sm rounded-xl bg-secondary-container
      px-gutter-md text-left font-label text-label-md text-on-surface focus-visible:outline-2
      focus-visible:outline-primary"
    onclick={() => void detailsStore.save(clearDnd(details, new Date()))}>
    <span class="min-w-0">{status}</span>
    <span class="shrink-0 text-primary">Quitar</span>
  </button>
{/if}
