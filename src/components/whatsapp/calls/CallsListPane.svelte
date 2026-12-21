<script lang="ts">
  import searchIcon from '../../../assets/icons/search.svg?raw';
  import { initialsFor } from '../../../scripts/chats-logic';
  import {
    callSummary,
    formatCallListTime,
    isGroupCall,
    type CallFilter,
    type CallGroup,
  } from '../../../scripts/calls-logic';

  interface Props {
    groups: CallGroup[];
    missed: number;
    filter: CallFilter;
    inputQuery: string;
    activeJid: string | null;
    now: number;
    onselect: (jid: string) => void;
    onfilter: (filter: CallFilter) => void;
    onquery: (value: string) => void;
    onnewcall: () => void;
  }

  let {
    groups,
    missed,
    filter,
    inputQuery,
    activeJid,
    now,
    onselect,
    onfilter,
    onquery,
    onnewcall,
  }: Props = $props();

  const FILTERS: { id: CallFilter; label: string }[] = [
    { id: 'all', label: 'Todas' },
    { id: 'missed', label: 'Perdidas' },
    { id: 'video', label: 'Video' },
    { id: 'group', label: 'Grupales' },
  ];
  const ICON = {
    addCall:
      'M20 15.5c-1.25 0-2.45-.2-3.57-.57a1.02 1.02 0 0 0-1.02.24l-2.2 2.2a15.045 '
      + '15.045 0 0 1-6.59-6.59l2.2-2.21a.96.96 0 0 0 .25-1A11.36 11.36 0 0 1 '
      + '8.5 4c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1 0 9.39 7.61 17 17 17 .55 0 1-.45 '
      + '1-1v-3.5c0-.55-.45-1-1-1zM19 12h2V9h-2V6h-2v3h-3v2h3v3h2v-3z',
    more: 'M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 '
      + '2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
    out: 'M9 5v2h6.59L4 18.59 5.41 20 17 8.41V15h2V5H9z',
    in: 'M20 5.41 18.59 4 7 15.59V9H5v10h10v-2H8.41L20 5.41z',
    video:
      'M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 '
      + '1-.45 1-1v-3.5l4 4v-11l-4 4z',
    voice:
      'M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 '
      + '1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 '
      + '0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 '
      + '1.02l-2.2 2.2z',
  };
  const ICON_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'border border-glass-specular/90 bg-surface-container-lowest/60 text-on-surface '
    + 'shadow-sm backdrop-blur-xl transition-colors duration-state-change '
    + 'hover:bg-surface-container-lowest/90 disabled:opacity-50';

  function chipClass(active: boolean): string {
    if (active) {
      return 'inline-flex shrink-0 items-center justify-center rounded-full border '
        + 'border-glass-specular/80 bg-secondary-container/90 px-gutter-sm py-gutter-xs '
        + 'font-label text-label-md text-on-secondary-container shadow-sm backdrop-blur-md';
    }
    return 'inline-flex shrink-0 items-center justify-center rounded-full border '
      + 'border-glass-specular/75 bg-surface-container-lowest/50 px-gutter-sm py-gutter-xs '
      + 'font-label text-label-md text-on-surface shadow-sm backdrop-blur-md '
      + 'transition-colors duration-state-change hover:bg-surface-container-lowest/85';
  }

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
  aria-label="Historial de llamadas"
  class="flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r border-glass-specular/60
    bg-surface-container-lowest/30 p-gutter-lg backdrop-blur-xl"
>
  <header class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <div class="flex min-w-0 items-center gap-gutter-sm">
      <h1 class="font-headline text-headline-lg text-on-surface">Llamadas</h1>
      {#if missed > 0}
        <span
          class="shrink-0 rounded-full border border-glass-specular/80
            bg-surface-container-lowest/60 px-gutter-sm py-0.5 font-label text-label-sm
            tabular-nums text-tertiary shadow-sm"
          >{missed} {missed === 1 ? 'perdida' : 'perdidas'}</span
        >
      {/if}
    </div>
    <div class="flex shrink-0 items-center gap-gutter-xs">
      <button type="button" aria-label="Nueva llamada" title="Nueva llamada" onclick={onnewcall}
        class={ICON_BUTTON}>
        <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.addCall} />
        </svg>
      </button>
      <button type="button" aria-label="Opciones de llamadas (próximamente)" title="Próximamente"
        disabled class={ICON_BUTTON}>
        <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.more} />
        </svg>
      </button>
    </div>
  </header>

  <form
    role="search"
    onsubmit={(event) => event.preventDefault()}
    class="flex w-full items-center gap-gutter-sm rounded-full border border-glass-specular/90
      bg-surface-container-lowest/55 px-gutter-lg py-gutter-sm shadow-sm backdrop-blur-xl
      transition-colors duration-state-change focus-within:border-primary/45
      focus-within:bg-surface-container-lowest/85"
  >
    <span
      class="inline-flex h-5 w-5 shrink-0 items-center justify-center text-on-surface-variant
        [&>svg]:h-full [&>svg]:w-full"
      aria-hidden="true">{@html searchIcon}</span
    >
    <input
      type="search"
      aria-label="Buscar llamadas o contactos"
      placeholder="Buscar llamadas o contactos"
      value={inputQuery}
      oninput={(event) => onquery(event.currentTarget.value)}
      class="w-full border-none bg-transparent p-0 font-body text-body-md text-on-surface
        placeholder:text-on-surface-variant focus-visible:outline-none"
    />
  </form>

  <div
    class="scrollbar-overlay flex flex-nowrap items-center gap-gutter-xs overflow-x-auto pb-0.5"
    role="group"
    aria-label="Filtrar llamadas"
  >
    {#each FILTERS as item (item.id)}
      <button
        type="button"
        aria-pressed={filter === item.id}
        onclick={() => onfilter(item.id)}
        class={chipClass(filter === item.id)}>{item.label}</button
      >
    {/each}
  </div>

  <div class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-xs overflow-y-auto pr-0.5">
    {#if groups.length === 0}
      <p class="px-gutter-xs py-gutter-lg text-center text-body-sm text-on-surface-variant">
        No hay llamadas que coincidan
      </p>
    {:else}
      {#each groups as group (group.chatJid)}
        {@const call = group.latest}
        {@const active = activeJid === group.chatJid}
        {@const missedCall = call.direction === 'missed'}
        <button
          type="button"
          aria-pressed={active}
          onclick={() => onselect(group.chatJid)}
          class={rowClass(active)}
        >
          <span
            class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2
              border-glass-specular/90 font-title text-title-md shadow-sm
              {isGroupCall(call)
                ? 'bg-primary-container text-on-primary-container'
                : 'bg-secondary-container text-on-secondary-container'}"
            aria-hidden="true">{initialsFor(group.name)}</span
          >
          <span class="flex min-w-0 flex-1 flex-col gap-0.5">
            <span class="flex items-baseline justify-between gap-gutter-sm">
              <span
                class="truncate font-title text-title-md
                  {missedCall ? 'text-error' : 'text-on-surface'}">{group.name}</span
              >
              <span
                class="shrink-0 font-mono text-mono-sm tabular-nums text-on-surface-variant"
                >{formatCallListTime(call.timestamp, now)}</span
              >
            </span>
            <span class="flex items-center justify-between gap-gutter-sm">
              <span
                class="flex min-w-0 items-center gap-1 text-body-sm
                  {missedCall ? 'text-error' : 'text-on-surface-variant'}"
              >
                <svg class="h-4 w-4 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d={call.direction === 'out' ? ICON.out : ICON.in} />
                </svg>
                <span class="truncate">{callSummary(call)}</span>
              </span>
              <svg
                class="h-4 w-4 shrink-0 text-on-surface-variant"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d={call.kind === 'video' ? ICON.video : ICON.voice} />
              </svg>
            </span>
          </span>
        </button>
      {/each}
    {/if}
  </div>
</aside>
