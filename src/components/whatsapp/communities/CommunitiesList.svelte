<script lang="ts">
  import type { WaCommunity } from '../../../types/wa';
  import { initialsFor } from '../../../scripts/chats-logic';
  import { communityActivityTime, communityListSummary } from '../../../scripts/communities-logic';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    ordered: WaCommunity[];
    selected: WaCommunity | null;
    loading: boolean;
    error: string;
    now: number;
    onselect: (jid: string) => void;
  }

  let { ordered, selected, loading, error, now, onselect }: Props = $props();

  const ICON_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center '
    + 'rounded-full text-on-surface transition-colors duration-state-change disabled:opacity-50';

  function rowClass(active: boolean): string {
    const base = 'flex w-full shrink-0 items-center gap-gutter-md rounded-lg border p-gutter-md '
      + 'text-left transition-colors duration-state-change';
    if (active) return `${base} glass-row-active ring-1 ring-glass-specular/50`;
    return `${base} border-transparent hover:border-glass-specular/70 `
      + 'hover:bg-surface-container-lowest/50';
  }
</script>

  <aside
    aria-label="Lista de comunidades"
    class="glass-panel flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r p-gutter-lg"
  >
    <header class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
      <div class="flex min-w-0 items-center gap-gutter-sm">
        <h1 class="font-headline text-headline-lg text-on-surface">Comunidades</h1>
        <span
          class="shrink-0 rounded-full border border-glass-specular/80
            glass-tint [--glass-tint-o:60%] px-gutter-sm py-0.5 font-label text-label-sm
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
        <Icon name="group_add" class="h-[18px] w-[18px]" />
      </button>
    </header>

    <button
      type="button"
      disabled
      title="Próximamente"
      aria-label="Nueva comunidad (próximamente)"
      class="glass-card flex w-full shrink-0 items-center gap-gutter-md rounded-xl p-gutter-md
        text-left transition-colors duration-state-change disabled:opacity-70"
    >
      <span
        class="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border-2
          border-glass-specular bg-primary text-on-primary shadow-sm"
        aria-hidden="true"
      >
        <Icon name="groups" class="h-6 w-6" />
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
                  class="shrink-0 font-body text-body-sm tabular-nums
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
