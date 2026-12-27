<script lang="ts">
  import { smoothWheel } from '../../../scripts/smooth-wheel';
  import { onMount, untrack } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import { chatInfoPanel, closeChatInfo, closePerson } from '../../../scripts/chat-info-panel.svelte';
  import { chatMediaViewer } from '../../../scripts/chat-media-viewer';
  import { onSaverChange } from '../../../scripts/background-saver';
  import { chatInfoCache, requestChatInfo } from '../../../scripts/people-data';
  import { initialsFor } from '../../../scripts/chats-logic';
  import type { Chat, ChatInfo } from '../../../types/wa';
  import { enterOnce } from '../../../scripts/message-motion';
  import Icon from '../../ui/Icon.svelte';
  import { infoSubtitle } from './chat-info-logic';
  import { createEscapeGuard, hasOpenLayer } from './escape-guard';
  import { watchChatCounts } from './live-counts';
  import { loadLocalCounts, loadPanelPhoto } from './panel-data';
  import InfoActions from './InfoActions.svelte';
  import InfoMedia from './InfoMedia.svelte';
  import InfoRows from './InfoRows.svelte';
  import CommonGroups from './CommonGroups.svelte';
  import GroupSections from './GroupSections.svelte';
  import InfoFiles from './InfoFiles.svelte';
  import MemberList from './MemberList.svelte';
  import PersonCard from './PersonCard.svelte';
  import { jumpFromPanel, PRESSABLE, ROW, searchInChat } from './panel-actions';

  let { chat }: { chat: Chat } = $props();
  let info = $state<ChatInfo | null>(null);
  let photo = $state<string | null>(null);
  let failed = $state(false);
  /** La red no respondió o devolvió partial: se conserva lo local y se avisa sin taparlo. */
  let networkFailed = $state(false);
  /** null: no disponible (ni chat_info ni la base local). */
  let counts = $state<{ media: number | null; starred: number | null }>({ media: null, starred: null });
  let largePhoto = $state(false);
  let attempt = $state(0);
  let closeButton = $state<HTMLButtonElement>();
  let panel = $state<HTMLElement>();
  let lastRequestJid: string | null = null;
  const jid = $derived(chat.jid);
  const current = $derived(info?.jid === jid ? info : null);
  const subtitle = $derived(infoSubtitle(current));
  const mediaCount = $derived(current ? current.media_count : null);
  const starredCount = $derived(current ? current.starred_count : null);
  const hasInfo = $derived(current !== null);

  $effect(() => {
    const target = jid;
    let alive = true;
    photo = null;
    largePhoto = false;
    const cancelPhoto = loadPanelPhoto(target, (url, full) => {
      if (!alive) return;
      photo = url || null;
      largePhoto = full && Boolean(url);
    });
    return () => { alive = false; cancelPhoto(); };
  });

  // Al abrir o cambiar de chat: una petición local y una completa; al reintentar, solo la completa.
  $effect(() => {
    const target = jid;
    if (attempt < 0) return;
    let alive = true;
    const first = lastRequestJid !== target;
    lastRequestJid = target;
    if (first) info = null;
    failed = false;
    networkFailed = false;
    const cancel = untrack(() => requestChatInfo(target, {
      update: (value, stage, definitive) => {
        if (!alive || value.jid !== target) return;
        info = value;
        if (stage === 'full' && definitive) networkFailed = false;
      },
      fail: (stage) => {
        if (!alive) return;
        if (stage === 'local' && !chatInfoCache.peek(target)) failed = true;
        else networkFailed = true;
      },
    }, { local: first }));
    return () => { alive = false; cancel(); };
  });

  // Un cambio del grupo recarga; al soltar la caché (bloqueo, sesión o ahorro) no queda nada aquí.
  onMount(() => {
    const stopCache = chatInfoCache.subscribe((key) => {
      if (key === null) {
        info = null;
        lastRequestJid = null;
      } else if (key === jid) attempt += 1;
    });
    const stopSaver = onSaverChange((saving) => { if (!saving) attempt += 1; });
    return () => { stopCache(); stopSaver(); };
  });

  // Los contadores se mantienen con los eventos de mensajes, sin repetir chat_info.
  // Sin chat_info, Multimedia y Destacados salen de la base local.
  $effect(() => {
    const target = jid;
    const unavailable = failed;
    const mediaBase = mediaCount;
    const starredBase = starredCount;
    const has = hasInfo;
    if (!has && !unavailable) {
      counts = { media: null, starred: null };
      return;
    }
    let alive = true;
    let stop = (): void => {};
    const follow = (base: typeof counts): void => {
      if (!alive) return;
      counts = base;
      if (!isTauriRuntime()) return;
      stop = watchChatCounts(target, { media: base.media ?? 0, starred: base.starred ?? 0 }, (next) => {
        counts = {
          media: base.media === null ? null : next.media,
          starred: base.starred === null ? null : next.starred,
        };
      });
    };
    if (has) follow({ media: mediaBase, starred: starredBase });
    else void loadLocalCounts(target).then(follow);
    return () => { alive = false; stop(); };
  });

  function retry(): void {
    attempt += 1;
  }

  const escape = createEscapeGuard(hasOpenLayer);

  function onKey(event: KeyboardEvent): void {
    if (!escape.claims(event) || !panel?.getClientRects().length) return;
    event.preventDefault();
    if (chatInfoPanel.person) closePerson();
    else closeChatInfo();
  }

  onMount(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButton?.focus({ preventScroll: true });
    return () => {
      const active = document.activeElement;
      if (opener?.isConnected && (active === document.body || panel?.contains(active))) {
        opener.focus({ preventScroll: true });
      }
    };
  });
</script>

<svelte:window onkeydowncapture={escape.capture} onkeydown={onKey} />

<aside bind:this={panel} use:enterOnce={'panel'} aria-label="Información del chat"
  class="chat-info glass-panel relative flex h-full min-h-0 w-[320px] shrink-0 flex-col overflow-hidden
    border-l text-on-surface">
  <button bind:this={closeButton} type="button" onclick={closeChatInfo} aria-label="Cerrar información"
    title="Cerrar información"
    class="chat-info-close absolute right-[calc(var(--spacing-gutter-md)+8px)] top-[calc(var(--spacing-gutter-md)+8px)] z-20
      inline-flex h-11 w-11 items-center justify-center rounded-full
      hover:bg-surface-container-high/50 focus-visible:outline-2 focus-visible:outline-primary">
    <Icon name="close" class="h-5 w-5" />
  </button>
  <div use:smoothWheel data-chat-info-scroll
    class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-md overflow-y-auto p-gutter-md">
  {#if chatInfoPanel.person}
    {#key `${chatInfoPanel.person.chatJid}|${chatInfoPanel.person.jid}`}
      <PersonCard target={chatInfoPanel.person} />
    {/key}
  {:else}
  <section class="glass-card relative flex shrink-0 flex-col items-center gap-gutter-sm rounded-3xl p-gutter-md">
    {#if photo && !largePhoto}
      <!-- Solo miniatura: sin la grande no hay visor que abrir. -->
      <img data-private src={photo} alt="" class="h-28 w-28 rounded-full border-2 border-glass-specular object-cover" />
    {:else if photo}
      <button type="button" aria-label="Ver foto" onclick={() => void chatMediaViewer.openPhoto(jid, chat.name)}
        class="h-28 w-28 overflow-hidden rounded-full border-2 border-glass-specular
          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
        <img data-private src={photo} alt="" class="h-full w-full object-cover" />
      </button>
    {:else}
      <div data-private aria-hidden="true" class="flex h-28 w-28 items-center justify-center rounded-full
        bg-secondary-container font-title text-title-lg text-on-secondary-container">{initialsFor(chat.name)}</div>
    {/if}
    <h2 data-private class="max-w-full break-words text-center font-title text-title-lg">{chat.name}</h2>
    {#if subtitle}
      <p data-private class="font-body text-body-sm text-on-surface-variant">{subtitle}</p>
    {:else if current?.partial && chat.kind === 'group' && !networkFailed}
      <p role="status" class="font-body text-body-sm text-on-surface-variant">Cargando miembros…</p>
    {/if}
    {#key jid}<InfoActions {chat} />{/key}
  </section>

  {#if failed}
    <p role="alert" class="flex items-center justify-between gap-gutter-sm font-body text-body-sm text-error">
      <span>{chat.kind === 'direct' ? 'No se pudo cargar el teléfono.' : 'No se pudieron cargar los miembros.'}</span>
      <button type="button" onclick={retry}
        class="glass-button min-h-11 rounded-full px-gutter-md text-on-surface">Reintentar</button>
    </p>
  {:else if !current}
    <p role="status" class="text-center font-body text-body-sm text-on-surface-variant">Cargando…</p>
  {/if}
  {#if networkFailed && !failed}
    <p role="status" class="glass-field flex items-center justify-between gap-gutter-sm rounded-2xl px-gutter-md py-gutter-xs font-body text-body-sm text-on-surface-variant">
      <span>{chat.kind === 'direct' ? 'No se pudo actualizar la información.' : 'No se pudieron cargar los miembros.'}</span>
      <button type="button" onclick={retry} aria-label="Reintentar"
        class="min-h-9 shrink-0 rounded-full px-gutter-sm font-label text-label-sm text-primary hover:underline
          focus-visible:outline-2 focus-visible:outline-primary">Reintentar</button>
    </p>
  {/if}
  {#if current?.about}
    <section aria-label="Info" class="glass-card rounded-3xl p-gutter-md">
      <p dir="auto" data-private class="select-text whitespace-pre-wrap break-words font-body text-body-md">{current.about}</p>
    </section>
  {:else if current?.partial && !networkFailed}
    <section aria-label="Info" aria-busy="true" data-partial class="glass-card rounded-3xl p-gutter-md">
      <p role="status" class="font-body text-body-sm text-on-surface-variant">Cargando información…</p>
    </section>
  {/if}
  {#if current?.group && !current.partial}{#key jid}<GroupSections group={current.group} />{/key}{/if}
  {#if current || failed}
    <section aria-label="En este chat" class="glass-card rounded-3xl p-gutter-sm">
      <button type="button" class={ROW + PRESSABLE} onclick={() => searchInChat(jid)}>
        <Icon name="search" class="h-5 w-5 shrink-0 text-primary" />Buscar en el chat
      </button>
      {#if current?.pinned}
        {@const pinned = current.pinned}
        <button type="button" class={ROW + PRESSABLE} onclick={() => jumpFromPanel(pinned.id, jid)}>
          <Icon name="push_pin" class="h-5 w-5 shrink-0 text-primary" />
          <span data-private class="min-w-0 flex-1 truncate">Fijado: {pinned.preview}</span>
        </button>
      {/if}
    </section>
  {/if}
  {#if counts.media}<InfoMedia {jid} total={counts.media} />{/if}
  {#if current || failed}
    {#key jid}<InfoFiles {jid} />{/key}
    {#key jid}<InfoRows {jid} kind={chat.kind} starred={counts.starred} />{/key}
  {/if}
  {#if chat.kind === 'group' && current?.partial && !networkFailed}
    <section aria-label="Miembros" aria-busy="true" data-partial
      class="glass-card flex min-h-[19rem] flex-col gap-gutter-sm rounded-3xl p-gutter-sm">
      <h3 class="px-gutter-sm font-title text-title-md text-on-surface">Miembros</h3>
      <p role="status" class="px-gutter-sm font-body text-body-sm text-on-surface-variant">Cargando miembros…</p>
      <div class="mx-gutter-sm h-11 rounded-full motion-skeleton" aria-hidden="true"></div>
      <div class="mx-gutter-sm flex flex-col gap-gutter-sm" aria-hidden="true">
        {#each [0, 1, 2, 3] as row (row)}
          <div class="h-11 rounded-2xl motion-skeleton"></div>
        {/each}
      </div>
    </section>
  {:else if chat.kind === 'group' && current?.partial && networkFailed}
    <section aria-label="Miembros" data-partial
      class="glass-card flex min-h-[19rem] flex-col gap-gutter-sm rounded-3xl p-gutter-sm">
      <h3 class="px-gutter-sm font-title text-title-md text-on-surface">Miembros</h3>
      <p role="status" class="px-gutter-sm font-body text-body-sm text-on-surface-variant">Sin conexión.</p>
    </section>
  {:else if current?.group && !current.partial}
    {#key jid}
      <MemberList group={current.group} chatJid={jid} total={current.member_count ?? current.group.participants.length} />
    {/key}
  {/if}
  {#if current?.common_groups}<CommonGroups groups={current.common_groups} />{/if}
  {/if}
  </div>
</aside>

<style>
  /* Flota encima de SU conversación cuando el PANEL es estrecho (no según la ventana):
     coincide con INFO_PANEL_FLOAT_MAX_WIDTH en scripts/info-panel-layout.ts. */
  @container (max-width: 699.98px) {
    :global(html) aside.chat-info {
      position: absolute;
      inset: 0 0 0 auto;
      z-index: 30;
      max-width: 100%;
      background-color: var(--color-surface) !important;
      background-image: none !important;
      box-shadow: var(--glass-shadow-float);
    }
  }
</style>
