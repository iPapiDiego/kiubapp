<script lang="ts">
  import { smoothWheel } from '../../../scripts/smooth-wheel';
  import type { Chat, WaCommunityGroup } from '../../../types/wa';
  import { initialsFor } from '../../../scripts/chats-logic';
  import {
    communityActivityTime,
    communityGroupChat,
    communityListSummary,
    orderedGroups,
    type CommunityView,
  } from '../../../scripts/communities-logic';
  import Icon from '../../ui/Icon.svelte';
  import ChatRow from '../ChatRow.svelte';

  interface Props {
    communities: CommunityView[];
    knownChats: Chat[];
    activeGroupJid: string | null;
    loading: boolean;
    error?: string;
    noticeClass?: string;
    onretry?: () => void;
    now: number;
    onselectgroup: (community: CommunityView, group: WaCommunityGroup, chat: Chat) => void;
  }

  let {
    communities, knownChats, activeGroupJid, loading, error = '', noticeClass = '', onretry, now, onselectgroup,
  }: Props = $props();

  function liveChat(jid: string): Chat | undefined {
    return knownChats.find((chat) => chat.jid === jid);
  }
</script>

<aside
  aria-label="Lista de comunidades"
  class="glass-panel flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r p-gutter-lg"
>
  <header data-window-title class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <div class="flex min-w-0 items-center gap-gutter-sm">
      <h1 class="font-headline text-headline-lg text-on-surface">Comunidades</h1>
      <span
        data-private
        class="shrink-0 rounded-full border border-glass-specular/80 glass-tint [--glass-tint-o:60%]
          px-gutter-sm py-0.5 font-label text-label-sm tabular-nums text-primary shadow-sm"
        >{communities.length}</span
      >
    </div>
  </header>

  {#if error && communities.length > 0}
    <p data-error-notice role="status" aria-live="polite" class={noticeClass}>
      <span>{error}</span>
      {#if onretry}
        <button type="button" onclick={onretry} aria-label="Reintentar"
          class="min-h-9 shrink-0 rounded-full px-gutter-sm font-label text-label-sm text-primary hover:underline
            focus-visible:outline-2 focus-visible:outline-primary">Reintentar</button>
      {/if}
    </p>
  {/if}

  <div use:smoothWheel class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-md overflow-y-auto pr-0.5">
    {#if loading && communities.length === 0}
      <div class="motion-skeleton" role="status"><span class="sr-only">Cargando comunidades…</span></div>
    {:else if error && communities.length === 0}
      <p role="alert" class="px-gutter-xs py-gutter-lg text-center text-body-sm text-error">
        {error}
      </p>
    {:else if communities.length === 0}
      <div class="glass-card mx-gutter-xs flex flex-col items-center gap-gutter-sm rounded-2xl p-gutter-lg text-center">
        <Icon name="groups" class="h-8 w-8 text-primary" />
        <p class="font-title text-title-md text-on-surface">No hay comunidades</p>
        <p class="text-body-sm text-on-surface-variant">
          Cuando pertenezcas a una comunidad, sus grupos aparecerán aquí.
        </p>
      </div>
    {:else}
      {#each communities as community (community.jid)}
        <section
          data-private
          class="glass-card flex flex-col gap-gutter-xs rounded-2xl border border-glass-specular/70 p-gutter-sm"
          aria-label={community.name}
        >
          <header class="flex items-center gap-gutter-sm px-gutter-xs py-gutter-xs">
            <span
              class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-2
                border-glass-specular/90 bg-primary-container font-title text-title-md
                text-on-primary-container shadow-sm"
              aria-hidden="true">{initialsFor(community.name)}</span
            >
            <div class="flex min-w-0 flex-1 flex-col">
              <div class="flex items-baseline justify-between gap-gutter-sm">
                <h2 class="truncate font-title text-title-md text-on-surface">{community.name}</h2>
                <span class="shrink-0 font-body text-body-sm tabular-nums text-on-surface-variant">
                  {communityActivityTime(community, now)}
                </span>
              </div>
              <p class="truncate text-body-sm text-on-surface-variant">
                {communityListSummary(community)}
              </p>
            </div>
          </header>
          <div class="flex flex-col">
            {#each orderedGroups(community) as group (group.jid)}
              {@const chat = communityGroupChat(community.jid, group, liveChat(group.jid))}
              <div class="flex items-center gap-1 pl-gutter-xs">
                {#if group.is_announcement}
                  <span class="sr-only">Avisos: </span>
                  <Icon name="campaign" class="h-4 w-4 shrink-0 text-primary" label="Avisos" />
                {/if}
                <div class="min-w-0 flex-1">
                  <ChatRow
                    chat={chat}
                    active={activeGroupJid === chat.jid}
                    {now}
                    optionId={`community-option-${chat.jid}`}
                    onselect={() => onselectgroup(community, group, chat)}
                  />
                </div>
              </div>
            {/each}
          </div>
        </section>
      {/each}
    {/if}
  </div>
</aside>
