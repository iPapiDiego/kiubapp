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
  const CONTROL = 'glass-field settings-control text-label-lg text-on-surface';

  async function choose(event: Event): Promise<void> {
    const select = event.currentTarget as HTMLSelectElement;
    if (select.value !== PICK_FILE) return onchange(select.value);
    select.value = value;
    const picked = await detailsStore.pickFile();
    if (picked) onchange(picked);
  }
</script>

<div class={['flex min-w-0 items-center gap-gutter-sm', stretch ? 'w-full' : 'flex-wrap']}>
  <span class={['glass-select-wrap min-w-0 max-w-full', stretch && 'flex-1']}>
    <select class="glass-field settings-control settings-select text-label-lg text-on-surface w-full" aria-label="Sonido de {label}" {value} onchange={choose}>
      {#if fallback}<option value="">{fallback}</option>{/if}
      {#each groups as group (group.label)}
        <optgroup label={group.label}>
          {#each group.options as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </optgroup>
      {/each}
    </select>
  </span>
  <button type="button" class="{CONTROL} shrink-0"
    aria-label="Escuchar el sonido de {label}" disabled={!detailsStore.native || value === 'none' || value === ''}
    onclick={() => void detailsStore.preview(value, kind)}>Escuchar</button>
</div>
