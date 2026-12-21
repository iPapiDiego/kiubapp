<script lang="ts">
  import type { WaStatusGroup } from '../../../types/wa';
  import StatusRow from './StatusRow.svelte';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    recent: WaStatusGroup[];
    viewed: WaStatusGroup[];
    newCount: number;
    selectedJid: string | null;
    now: number;
    onselect: (jid: string) => void;
    oncompose: () => void;
  }

  let { recent, viewed, newCount, selectedJid, now, onselect, oncompose }: Props = $props();

  const ICON_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center '
    + 'rounded-full text-on-surface transition-colors duration-state-change disabled:opacity-50';
</script>

<aside
  aria-label="Lista de estados"
  class="glass-panel flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r p-gutter-lg"
>
  <header class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <div class="flex min-w-0 items-center gap-gutter-sm">
      <h1 class="font-headline text-headline-lg text-on-surface">Estados</h1>
      {#if newCount > 0}
        <span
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
      <button type="button" aria-label="Privacidad de estados (próximamente)"
        title="Próximamente" disabled class={ICON_BUTTON}>
        <Icon name="more_horiz" class="h-[18px] w-[18px]" />
      </button>
    </div>
  </header>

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

  <div class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-xs overflow-y-auto pr-0.5">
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
