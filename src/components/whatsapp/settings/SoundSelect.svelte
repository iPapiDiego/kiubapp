<script lang="ts">
  import { PICK_FILE, soundGroups } from '../../../scripts/notification-details';
  import { detailsStore } from '../../../scripts/notification-details-store.svelte';
  import type { NotificationKind, SoundChoice } from '../../../types/notifications';

  let { kind, value, label, onchange, fallback, stretch = false }: {
    kind: NotificationKind;
    value: SoundChoice;
    label: string;
    onchange: (sound: SoundChoice) => void;
    /** Primera opción de un chat: seguir el sonido del tipo. */
    fallback?: string;
    /** Una sola fila a todo el ancho: el selector ocupa lo que deje el botón. */
    stretch?: boolean;
  } = $props();

  const groups = $derived(
    detailsStore.view
      ? soundGroups(kind, detailsStore.view.details, detailsStore.view.systemSounds)
      : [],
  );
  const CONTROL = 'min-h-11 rounded-lg border border-outline-variant bg-surface-container px-gutter-sm '
    + 'text-label-lg text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 '
    + 'focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50';

  async function choose(event: Event): Promise<void> {
    const select = event.currentTarget as HTMLSelectElement;
    if (select.value !== PICK_FILE) return onchange(select.value);
    select.value = value;
    const picked = await detailsStore.pickFile();
    if (picked) onchange(picked);
  }
</script>

<div class={['flex min-w-0 items-center gap-gutter-sm', stretch ? 'w-full' : 'flex-wrap']}>
  <select class={[CONTROL, 'max-w-full min-w-0', stretch && 'flex-1']} aria-label="Sonido de {label}" {value} onchange={choose}>
    {#if fallback}<option value="">{fallback}</option>{/if}
    {#each groups as group (group.label)}
      <optgroup label={group.label}>
        {#each group.options as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </optgroup>
    {/each}
  </select>
  <button type="button" class="{CONTROL} shrink-0 hover:bg-surface-container-high"
    aria-label="Escuchar el sonido de {label}" disabled={!detailsStore.native || value === 'none' || value === ''}
    onclick={() => void detailsStore.preview(value, kind)}>Escuchar</button>
</div>
