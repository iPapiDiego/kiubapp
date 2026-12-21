<script lang="ts">
  import type { WaStatusGroup } from '../../../types/wa';
  import { initialsFor } from '../../../scripts/chats-logic';
  import StatusRow from './StatusRow.svelte';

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

  const ICON = {
    addPhoto: 'M19 7v2.99s-1.99.01-2 0V7h-3s.01-1.99 0-2h3V2h2v3h3v2h-3zm-3 4V8h-3V5H5c-1.1 '
      + '0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2v-8h-3zM5 19l3-4 2 3 3-4 4 5H5z',
    more: 'M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 '
      + '2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
    plus: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  };
  const ICON_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'border border-glass-specular/90 bg-surface-container-lowest/60 text-on-surface shadow-sm '
    + 'backdrop-blur-xl transition-colors duration-state-change '
    + 'hover:bg-surface-container-lowest/90 disabled:opacity-50';
</script>

<aside
  aria-label="Lista de estados"
  class="flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r border-glass-specular/60
    bg-surface-container-lowest/30 p-gutter-lg backdrop-blur-xl"
>
  <header class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <div class="flex min-w-0 items-center gap-gutter-sm">
      <h1 class="font-headline text-headline-lg text-on-surface">Estados</h1>
      {#if newCount > 0}
        <span
          class="shrink-0 rounded-full border border-glass-specular/80
            bg-surface-container-lowest/60 px-gutter-sm py-0.5 font-label text-label-sm
            tabular-nums text-primary shadow-sm"
          >{newCount} {newCount === 1 ? 'nuevo' : 'nuevos'}</span
        >
      {/if}
    </div>
    <div class="flex shrink-0 items-center gap-gutter-xs">
      <button type="button" aria-label="Nuevo estado" title="Nuevo estado" onclick={oncompose}
        class={ICON_BUTTON}>
        <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.addPhoto} />
        </svg>
      </button>
      <button type="button" aria-label="Privacidad de estados (próximamente)"
        title="Próximamente" disabled class={ICON_BUTTON}>
        <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.more} />
        </svg>
      </button>
    </div>
  </header>

  <button
    type="button"
    onclick={oncompose}
    class="flex w-full shrink-0 items-center gap-gutter-md rounded-xl border
      border-glass-specular/85 bg-surface-container-lowest/55 p-gutter-md text-left shadow-sm
      backdrop-blur-xl transition-colors duration-state-change
      hover:bg-surface-container-lowest/75"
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
        <svg class="h-3 w-3" viewBox="0 0 24 24" fill="currentColor">
          <path d={ICON.plus} />
        </svg>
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
