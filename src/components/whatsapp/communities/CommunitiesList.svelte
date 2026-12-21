<script lang="ts">
  import type { WaCommunity } from '../../../types/wa';
  import { initialsFor } from '../../../scripts/chats-logic';
  import { communityActivityTime, communityListSummary } from '../../../scripts/communities-logic';
  import { ICON, ICON_BUTTON } from './communities-icons';

  interface Props {
    ordered: WaCommunity[];
    selected: WaCommunity | null;
    loading: boolean;
    error: string;
    now: number;
    onselect: (jid: string) => void;
  }

  let { ordered, selected, loading, error, now, onselect }: Props = $props();

  function rowClass(active: boolean): string {
    const base = 'flex w-full shrink-0 items-center gap-gutter-md rounded-lg p-gutter-md '
      + 'text-left transition-all duration-state-change';
    if (active) {
      return `${base} border border-glass-specular bg-surface-container-lowest/70 shadow-md `
        + 'ring-1 ring-glass-specular/50 backdrop-blur-xl';
    }
    return `${base} border border-transparent `
      + 'hover:border-glass-specular/70 hover:bg-surface-container-lowest/50';
  }
</script>

  <aside
    aria-label="Lista de comunidades"
    class="flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r
      border-glass-specular/60 bg-surface-container-lowest/30 p-gutter-lg backdrop-blur-xl"
  >
    <header class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
      <div class="flex min-w-0 items-center gap-gutter-sm">
        <h1 class="font-headline text-headline-lg text-on-surface">Comunidades</h1>
        <span
          class="shrink-0 rounded-full border border-glass-specular/80
            bg-surface-container-lowest/60 px-gutter-sm py-0.5 font-label text-label-sm
            tabular-nums text-primary shadow-sm"
          >{ordered.length}</span
        >
      </div>
      <button
        type="button"
        aria-label="Nueva comunidad (próximamente)"
        title="Próximamente"
        disabled
        class={ICON_BUTTON}
      >
        <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.groupAdd} />
        </svg>
      </button>
    </header>

    <button
      type="button"
      disabled
      title="Próximamente"
      aria-label="Nueva comunidad (próximamente)"
      class="flex w-full shrink-0 items-center gap-gutter-md rounded-xl border
        border-glass-specular/85 bg-surface-container-lowest/55 p-gutter-md text-left shadow-sm
        backdrop-blur-xl disabled:opacity-70"
    >
      <span
        class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2
          border-glass-specular bg-primary text-on-primary shadow-sm"
        aria-hidden="true"
      >
        <svg class="h-6 w-6" viewBox="0 0 24 24" fill="currentColor">
          <path d={ICON.groups} />
        </svg>
      </span>
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="truncate font-title text-title-md text-on-surface">Nueva comunidad</span>
        <span class="truncate text-body-sm text-on-surface-variant">Próximamente</span>
      </span>
    </button>

    <div class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-xs overflow-y-auto pr-0.5">
      {#if loading}
        <p class="px-gutter-xs py-gutter-lg text-center text-body-sm text-on-surface-variant">
          Cargando comunidades…
        </p>
      {:else if error}
        <p role="alert" class="px-gutter-xs py-gutter-lg text-center text-body-sm text-error">
          {error}
        </p>
      {:else if ordered.length === 0}
        <p class="px-gutter-xs py-gutter-lg text-center text-body-sm text-on-surface-variant">
          No hay comunidades
        </p>
      {:else}
        {#each ordered as entry (entry.jid)}
          {@const active = selected?.jid === entry.jid}
          <button
            type="button"
            aria-pressed={active}
            onclick={() => onselect(entry.jid)}
            class={rowClass(active)}
          >
            <span
              class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2
                border-glass-specular/90 bg-primary-container font-title text-title-md
                text-on-primary-container shadow-sm"
              aria-hidden="true">{initialsFor(entry.name)}</span
            >
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="flex items-baseline justify-between gap-gutter-sm">
                <span class="truncate font-title text-title-md text-on-surface">{entry.name}</span>
                <span
                  class="shrink-0 font-mono text-mono-sm tabular-nums
                    {active ? 'text-primary' : 'text-on-surface-variant'}"
                  >{communityActivityTime(entry, now)}</span
                >
              </span>
              <span class="truncate text-body-sm text-on-surface-variant">
                {communityListSummary(entry)}
              </span>
            </span>
          </button>
        {/each}
      {/if}
    </div>
  </aside>
