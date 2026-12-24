<script lang="ts">
  import { onMount } from 'svelte';
  import { KINDS, withType } from '../../../scripts/notification-details';
  import { detailsStore } from '../../../scripts/notification-details-store.svelte';
  import type { NotificationKind, NotificationTypeSetting } from '../../../types/notifications';
  import NotificationDnd from './NotificationDnd.svelte';
  import SoundSelect from './SoundSelect.svelte';

  const details = $derived(detailsStore.view?.details);
  onMount(() => detailsStore.load());

  function update(kind: NotificationKind, change: Partial<NotificationTypeSetting>): void {
    if (details) void detailsStore.save(withType(details, kind, change));
  }
</script>

{#if details}
  <section class="glass-card flex flex-col gap-gutter-md rounded-2xl p-gutter-lg" aria-labelledby="types-title">
    <div>
      <h3 id="types-title" class="font-title text-title-lg text-on-surface">Tipos de aviso</h3>
      <p class="text-body-sm text-on-surface-variant">Elige qué avisa y cómo suena</p>
    </div>
    <ul class="settings-rows">
      {#each KINDS as kind (kind.id)}
        <li class="flex flex-wrap items-center justify-between gap-gutter-md py-gutter-md">
          <label class="flex min-h-11 min-w-0 cursor-pointer items-center gap-gutter-md">
            <input type="checkbox" class="h-5 w-5 shrink-0 accent-primary" checked={details[kind.id].enabled}
              onchange={(e) => update(kind.id, { enabled: e.currentTarget.checked })} />
            <span class="min-w-0">
              <span class="block font-title text-title-md text-on-surface">{kind.label}</span>
              <span class="block text-body-sm text-on-surface-variant">{kind.hint}</span>
            </span>
          </label>
          {#if details[kind.id].enabled}
            <div class="flex min-w-0 flex-wrap items-center gap-gutter-sm">
              {#if kind.id === 'groups'}
                <select aria-label="Qué avisa en grupos"
                  class="min-h-11 rounded-lg border border-outline-variant bg-surface-container px-gutter-sm
                    text-label-lg text-on-surface focus-visible:outline-2 focus-visible:outline-primary"
                  value={details.groupsMentionsOnly ? 'mentions' : 'all'}
                  onchange={(e) => void detailsStore.save(
                    { ...details, groupsMentionsOnly: e.currentTarget.value === 'mentions' })}>
                  <option value="all">Todos los mensajes</option>
                  <option value="mentions">Solo menciones y respuestas</option>
                </select>
              {/if}
              <SoundSelect kind={kind.id} label={kind.label} value={details[kind.id].sound}
                onchange={(sound) => update(kind.id, { sound })} />
            </div>
          {/if}
        </li>
      {/each}
    </ul>
    {#if details.custom.length > 0}
      <div class="flex flex-col gap-gutter-xs">
        <h4 class="font-title text-title-md text-on-surface">Mis archivos</h4>
        {#each details.custom as sound (sound.id)}
          <div class="flex items-center justify-between gap-gutter-md">
            <span class="min-w-0 truncate text-body-md text-on-surface">{sound.label}</span>
            <button type="button" aria-label="Quitar el sonido {sound.label}"
              class="min-h-11 rounded-lg border border-outline-variant px-4 text-label-lg text-on-surface
                hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-primary"
              onclick={() => void detailsStore.removeSound(sound.id)}>Quitar</button>
          </div>
        {/each}
      </div>
    {/if}
    {#if detailsStore.error}
      <p role="alert" class="text-body-sm text-error">{detailsStore.error}</p>
    {/if}
  </section>
  <NotificationDnd />
{/if}
