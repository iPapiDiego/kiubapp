<script lang="ts">
  import { smoothWheel } from '../../../scripts/smooth-wheel';
  import { onMount, tick } from 'svelte';
  import { openPerson } from '../../../scripts/chat-info-panel.svelte';
  import { filterMembers, memberName, roleLabel, visibleRange } from '../../../scripts/people-logic';
  import { currentTextScale, subscribeTextScale, textScaleFactor, type TextScale } from '../../../scripts/text-scale';
  import type { GroupDetails } from '../../../types/people';
  import MemberRow from './MemberRow.svelte';

  let { group, chatJid, total }: { group: GroupDetails; chatJid: string; total: number } = $props();
  const ROWS_SHOWN = 8;
  let query = $state('');
  let scrollTop = $state(0);
  let focused = $state(0);
  let textScale = $state<TextScale>(currentTextScale());
  let list = $state<HTMLDivElement>();
  const row = $derived(Math.round(52 * textScaleFactor(textScale)));
  const members = $derived(filterMembers(group.participants, query));
  const viewport = $derived(row * Math.min(ROWS_SHOWN, members.length));
  const range = $derived(visibleRange(scrollTop, viewport, row, members.length));
  const active = $derived(Math.min(focused, Math.max(0, members.length - 1)));

  onMount(() => subscribeTextScale((value) => { textScale = value; }));

  function search(value: string): void {
    query = value;
    focused = 0;
    scrollTop = 0;
    if (list) list.scrollTop = 0;
  }

  async function move(index: number): Promise<void> {
    focused = Math.max(0, Math.min(members.length - 1, index));
    if (!list) return;
    const top = focused * row;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + row > list.scrollTop + viewport) list.scrollTop = top + row - viewport;
    scrollTop = list.scrollTop;
    await tick();
    list.querySelector<HTMLElement>(`[data-index="${focused}"] button`)?.focus({ preventScroll: true });
  }

  function onKey(event: KeyboardEvent): void {
    const steps: Record<string, number> = {
      ArrowDown: active + 1, ArrowUp: active - 1, Home: 0, End: members.length - 1,
      PageDown: active + ROWS_SHOWN, PageUp: active - ROWS_SHOWN,
    };
    const next = steps[event.key];
    if (next === undefined) return;
    event.preventDefault();
    void move(next);
  }
</script>

<section aria-labelledby="group-members" class="glass-card flex flex-col gap-gutter-sm rounded-3xl p-gutter-sm">
  <h3 id="group-members" class="px-gutter-sm font-title text-title-md text-on-surface">
    {total === 1 ? '1 miembro' : `${total} miembros`}
  </h3>
  <input type="search" value={query} oninput={(event) => search(event.currentTarget.value)} maxlength="100"
    aria-label="Buscar miembros" placeholder="Buscar miembros"
    class="glass-field min-h-11 w-full rounded-full px-gutter-md font-body text-body-md text-on-surface
      focus-visible:outline-2 focus-visible:outline-primary" />
  <p role="status" class="sr-only">{query ? `${members.length} resultados` : ''}</p>
  {#if members.length === 0}
    <p class="px-gutter-sm py-gutter-sm font-body text-body-sm text-on-surface-variant">Nadie coincide.</p>
  {:else}
    <!-- Lista virtual: las flechas, Inicio y Fin recorren todas las personas. -->
    <!-- svelte-ignore a11y_no_noninteractive_element_interactions (las filas son botones; aquí solo llegan sus teclas) -->
    <div use:smoothWheel bind:this={list} role="list" aria-label="Miembros del grupo" class="scrollbar-overlay overflow-y-auto"
      style="height: {viewport}px" onscroll={() => (scrollTop = list?.scrollTop ?? 0)} onkeydown={onKey}>
      <div class="relative" style="height: {members.length * row}px">
        {#each members.slice(range.start, range.end) as member, offset (member.jid)}
          {@const index = range.start + offset}
          <div role="listitem" data-index={index} aria-setsize={members.length} aria-posinset={index + 1}
            class="absolute inset-x-0" style="top: {index * row}px">
            <MemberRow {member} role={roleLabel(group, member)} height={row}
              tabindex={index === active || (active < range.start && offset === 0) ? 0 : -1}
              onfocus={() => (focused = index)}
              onopen={() => openPerson(member.jid, memberName(member), chatJid)} />
          </div>
        {/each}
      </div>
    </div>
  {/if}
</section>
