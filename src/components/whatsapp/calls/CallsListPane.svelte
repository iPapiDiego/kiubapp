<script lang="ts">
  import { initialsFor } from '../../../scripts/chats-logic';
  import {
    callSummary,
    formatCallListTime,
    isGroupCall,
    type CallFilter,
    type CallGroup,
  } from '../../../scripts/calls-logic';
  import Icon from '../../ui/Icon.svelte';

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
  const ICON_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center '
    + 'rounded-full text-on-surface transition-colors duration-state-change disabled:opacity-50';

  function chipClass(active: boolean): string {
    return 'glass-chip inline-flex shrink-0 items-center justify-center rounded-full '
      + 'px-gutter-sm py-gutter-xs font-label text-label-md transition-colors '
      + 'duration-state-change ' + (active ? '' : 'text-on-surface hover:bg-surface-container-lowest/85');
  }

  function rowClass(active: boolean): string {
    const base = 'flex w-full shrink-0 items-center gap-gutter-md rounded-lg p-gutter-md '
      + 'text-left transition-all duration-state-change border ';
    if (active) return `${base} glass-row-active ring-1 ring-glass-specular/50`;
    return `${base} border-transparent `
      + 'hover:border-glass-specular/70 hover:bg-surface-container-lowest/50';
  }
</script>

<aside
  aria-label="Historial de llamadas"
  class="glass-panel flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r p-gutter-lg"
>
  <header class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <div class="flex min-w-0 items-center gap-gutter-sm">
      <h1 class="font-headline text-headline-lg text-on-surface">Llamadas</h1>
      {#if missed > 0}
        <span
          class="shrink-0 rounded-full border border-glass-specular/80
            glass-tint [--glass-tint-o:60%] px-gutter-sm py-0.5 font-label text-label-sm
            tabular-nums text-tertiary shadow-sm"
          >{missed} {missed === 1 ? 'perdida' : 'perdidas'}</span
        >
      {/if}
    </div>
    <div class="flex shrink-0 items-center gap-gutter-xs">
      <button type="button" aria-label="Nueva llamada" title="Nueva llamada" onclick={onnewcall}
        class={ICON_BUTTON}>
        <Icon name="call" class="h-[18px] w-[18px]" />
      </button>
      <button type="button" aria-label="Opciones de llamadas (próximamente)" title="Próximamente"
        disabled class={ICON_BUTTON}>
        <Icon name="more_horiz" class="h-[18px] w-[18px]" />
      </button>
    </div>
  </header>

  <form
    role="search"
    onsubmit={(event) => event.preventDefault()}
    class="glass-field flex w-full items-center gap-gutter-sm rounded-full px-gutter-lg
      py-gutter-sm transition-colors duration-state-change"
  >
    <Icon name="search" class="h-5 w-5 text-on-surface-variant" />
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
                class="shrink-0 font-body text-body-sm tabular-nums text-on-surface-variant"
                >{formatCallListTime(call.timestamp, now)}</span
              >
            </span>
            <span class="flex items-center justify-between gap-gutter-sm">
              <span
                class="flex min-w-0 items-center gap-1 text-body-sm
                  {missedCall ? 'text-error' : 'text-on-surface-variant'}"
              >
                <Icon
                  name={call.direction === 'out' ? 'call_made' : 'call_received'}
                  class="h-4 w-4 shrink-0"
                />
                <span class="truncate">{callSummary(call)}</span>
              </span>
              <Icon
                name={call.kind === 'video' ? 'videocam' : 'call'}
                class="h-4 w-4 shrink-0 text-on-surface-variant"
              />
            </span>
          </span>
        </button>
      {/each}
    {/if}
  </div>
</aside>
