<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { waOpenLocation } from '../../../lib/tauri/rich';
  import { formatCoordinates } from '../../../scripts/location-parse';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    message: Message;
  }
  let { message }: Props = $props();

  let opening = $state(false);
  let error = $state('');

  const location = $derived(message.location ?? null);
  const coordinates = $derived(
    location ? formatCoordinates(location.latitude, location.longitude) : '',
  );
  const title = $derived(location?.name?.trim() || 'Ubicación');
  const address = $derived(location?.address?.trim() || '');

  async function openMaps(): Promise<void> {
    const place = location;
    if (!place || opening) return;
    opening = true;
    error = '';
    try {
      await waOpenLocation(place.latitude, place.longitude);
    } catch {
      error = 'No se pudo abrir el mapa.';
    } finally {
      opening = false;
    }
  }
</script>

<section
  data-private
  aria-label="Ubicación"
  class="flex w-full min-w-0 max-w-64 flex-col gap-gutter-xs text-on-surface"
>
  {#if location}
    <div class="flex items-start gap-gutter-sm">
      <span
        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary"
        aria-hidden="true"
      >
        <Icon name="location_on" class="h-5 w-5" />
      </span>
      <span class="flex min-w-0 flex-col gap-0.5">
        <span dir="auto" class="break-words font-label text-label-lg font-semibold">{title}</span>
        {#if address}
          <span dir="auto" class="break-words font-body text-body-sm text-on-surface-variant">{address}</span>
        {/if}
        <span dir="ltr" class="font-body text-body-sm tabular-nums text-on-surface-variant">{coordinates}</span>
      </span>
    </div>
    <button
      type="button"
      disabled={opening}
      onclick={() => void openMaps()}
      class="inline-flex min-h-9 w-fit items-center gap-1.5 rounded-full border border-glass-specular/80
        px-gutter-md font-label text-label-md text-primary transition-colors duration-state-change
        hover:bg-surface-container-high/70 focus-visible:outline-2 focus-visible:outline-offset-2
        focus-visible:outline-primary disabled:opacity-60"
    >
      <Icon name="directions_car" class="h-4 w-4" />
      Abrir en mapas
    </button>
    {#if error}
      <p role="alert" class="font-body text-body-sm text-error">{error}</p>
    {/if}
  {/if}
</section>
