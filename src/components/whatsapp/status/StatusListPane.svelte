<script lang="ts">
  import { smoothWheel } from '../../../scripts/smooth-wheel';
  import type { WaStatusGroup } from '../../../types/wa';
  import { waStatusDelete } from '../../../lib/tauri/rich';
  import { statusGroupSummary } from '../../../scripts/status-logic';
  import StatusPhotoDialog from './StatusPhotoDialog.svelte';
  import StatusRow from './StatusRow.svelte';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    recent: WaStatusGroup[];
    viewed: WaStatusGroup[];
    own?: WaStatusGroup[];
    newCount: number;
    selectedJid: string | null;
    now: number;
    onselect: (jid: string) => void;
    oncompose: () => void;
    onstatuschange?: () => void;
  }

  let {
    recent,
    viewed,
    own = [],
    newCount,
    selectedJid,
    now,
    onselect,
    oncompose,
    onstatuschange,
  }: Props = $props();

  const ICON_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center '
    + 'rounded-full text-on-surface transition-colors duration-state-change disabled:opacity-50';

  let photoOpen = $state(false);
  let deleting = $state<string | null>(null);
  let notice = $state('');
  let deleteError = $state('');
  let photoError = $state('');

  async function removeStatus(id: string): Promise<void> {
    if (deleting) return;
    deleting = id;
    notice = '';
    deleteError = '';
    try {
      const result = await waStatusDelete(id);
      if (result === null) return;
      notice = 'Estado eliminado.';
      onstatuschange?.();
    } catch {
      deleteError = 'No se pudo eliminar el estado.';
    } finally {
      if (deleting === id) deleting = null;
    }
  }
</script>

<aside
  aria-label="Lista de estados"
  class="glass-panel flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r p-gutter-lg"
>
  <header data-window-title class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <div class="flex min-w-0 items-center gap-gutter-sm">
      <h1 class="font-headline text-headline-lg text-on-surface">Estados</h1>
      {#if newCount > 0}
        <span
          data-private
          class="shrink-0 rounded-full border border-glass-specular/80
            glass-tint [--glass-tint-o:60%] px-gutter-sm py-0.5 font-label text-label-sm
            tabular-nums text-primary shadow-sm"
          >{newCount} {newCount === 1 ? 'nuevo' : 'nuevos'}</span
        >
      {/if}
    </div>
    <div class="flex shrink-0 items-center gap-gutter-xs">
      <button type="button" aria-label="Nuevo estado" title="Nuevo estado" onclick={oncompose}
        class={ICON_BUTTON}>
        <Icon name="add_a_photo" class="h-[18px] w-[18px]" />
      </button>
    </div>
  </header>

  <div class="flex shrink-0 flex-col gap-gutter-xs">
    <button
      type="button"
      onclick={oncompose}
      class="glass-card flex w-full shrink-0 items-center gap-gutter-md rounded-xl p-gutter-md
        text-left transition-colors duration-state-change"
    >
      <span class="relative shrink-0" aria-hidden="true">
        <span
          class="flex h-12 w-12 items-center justify-center rounded-full border-2
            border-glass-specular bg-secondary-container font-title text-title-md
            text-on-secondary-container shadow-sm">YO</span
        >
        <span
          class="absolute -bottom-0.5 -right-0.5 inline-flex h-5 w-5 items-center justify-center
            rounded-full border-2 border-surface-container-lowest bg-primary text-on-primary shadow-sm"
        >
          <Icon name="add" class="h-3 w-3" />
        </span>
      </span>
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="truncate font-title text-title-md text-on-surface">Mi estado</span>
        <span class="truncate text-body-sm text-on-surface-variant">Añadir una foto o texto</span>
      </span>
    </button>
    <button
      type="button"
      onclick={() => { photoOpen = true; notice = ''; deleteError = ''; photoError = ''; }}
      class="glass-button inline-flex min-h-9 w-fit items-center gap-1.5 rounded-full px-gutter-md
        font-label text-label-sm text-primary focus-visible:outline-2 focus-visible:outline-primary"
    >
      <Icon name="add_a_photo" class="h-4 w-4" />
      Estado con foto
    </button>
    {#if own.length > 0}
      <section aria-label="Mi estado" class="flex flex-col gap-gutter-xs rounded-xl border border-glass-specular/70 p-gutter-sm">
        {#each own as group (group.jid)}
          <p class="font-label text-label-sm text-on-surface-variant">{statusGroupSummary(group, now)}</p>
          {#each group.items as item (item.id)}
            <div class="flex items-center justify-between gap-gutter-sm">
              <button
                type="button"
                data-private
                onclick={() => onselect(group.jid)}
                class="flex min-w-0 flex-1 items-center gap-gutter-xs rounded-lg px-gutter-xs py-1 text-left hover:bg-surface-container-high/70 focus-visible:outline-2 focus-visible:outline-primary"
              >
                <Icon name={item.kind === 'image' ? 'image' : 'chat'} class="h-4 w-4 shrink-0 text-primary" />
                <span class="truncate font-body text-body-sm text-on-surface">{item.text?.trim() || (item.kind === 'image' ? 'Foto' : 'Estado')}</span>
              </button>
              <button
                type="button"
                disabled={deleting !== null}
                onclick={() => void removeStatus(item.id)}
                class="min-h-8 shrink-0 rounded-full px-gutter-sm font-label text-label-sm text-error hover:bg-error-container/60 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
              >{deleting === item.id ? 'Eliminando…' : 'Eliminar estado'}</button>
            </div>
          {/each}
        {/each}
      </section>
    {/if}
    {#if notice}
      <p role="status" aria-live="polite" class="px-gutter-xs font-body text-body-sm text-primary">{notice}</p>
    {/if}
    {#if deleteError}
      <p role="alert" class="px-gutter-xs font-body text-body-sm text-error">{deleteError}</p>
    {/if}
    {#if photoError}
      <p role="alert" class="px-gutter-xs font-body text-body-sm text-error">{photoError}</p>
    {/if}
  </div>

  <div use:smoothWheel class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-xs overflow-y-auto pr-0.5">
    {#if recent.length === 0 && viewed.length === 0}
      <p class="px-gutter-xs py-gutter-lg text-center text-body-sm text-on-surface-variant">
        No hay estados recientes
      </p>
    {/if}
    {#if recent.length > 0}
      <p class="px-gutter-xs pt-gutter-xs font-label text-label-md text-on-surface-variant">
        Recientes
      </p>
      {#each recent as group (group.jid)}
        <StatusRow {group} active={selectedJid === group.jid} {now} {onselect} />
      {/each}
    {/if}
    {#if viewed.length > 0}
      <p class="px-gutter-xs pt-gutter-sm font-label text-label-md text-on-surface-variant">
        Vistos
      </p>
      {#each viewed as group (group.jid)}
        <StatusRow {group} active={selectedJid === group.jid} {now} {onselect} />
      {/each}
    {/if}
  </div>
</aside>

{#if photoOpen}
  <StatusPhotoDialog
    onclose={() => { photoOpen = false; }}
    onpublished={() => { photoError = ''; notice = 'Estado publicado.'; onstatuschange?.(); }}
    onfailed={(message) => { photoError = message; }}
  />
{/if}
