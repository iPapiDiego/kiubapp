<script lang="ts">
  import { smoothWheel } from '../../../scripts/smooth-wheel';
  import { onMount, untrack } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import { chatInfoPanel, closeChatInfo, closePerson } from '../../../scripts/chat-info-panel.svelte';
  import { chatMediaViewer } from '../../../scripts/chat-media-viewer';
  import { onSaverChange } from '../../../scripts/background-saver';
  import { chatInfoCache } from '../../../scripts/people-data';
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
  /** null: no disponible (ni chat_info ni la base local). */
  let counts = $state<{ media: number | null; starred: number | null }>({ media: null, starred: null });
  let largePhoto = $state(false);
  let attempt = $state(0);
  let closeButton = $state<HTMLButtonElement>();
  let panel = $state<HTMLElement>();
  const jid = $derived(chat.jid);
  const current = $derived(info?.jid === jid ? info : null);
  const subtitle = $derived(infoSubtitle(current));

  $effect(() => {
    const target = jid;
    let alive = true;
    photo = null;
    largePhoto = false;
    loadPanelPhoto(target, (url, full) => {
      if (!alive) return;
      photo = url;
      largePhoto = full;
    });
    return () => { alive = false; };
  });

  // Solo al abrir, cambiar de chat o reintentar; nombre y silencio salen del chat en vivo.
  $effect(() => {
    void jid;
    void attempt;
    let alive = true;
    failed = false;
    void untrack(() => chatInfoCache.get(chat.jid))
      .then((value) => { if (alive) info = value; })
      .catch(() => { if (alive) failed = true; });
    return () => { alive = false; };
  });

  // Un cambio del grupo recarga; al soltar la caché (bloqueo, sesión o ahorro) no queda nada aquí.
  onMount(() => {
    const stopCache = chatInfoCache.subscribe((key) => {
      if (key === null) info = null;
      else if (key === jid) attempt += 1;
    });
    const stopSaver = onSaverChange((saving) => { if (!saving) attempt += 1; });
    return () => { stopCache(); stopSaver(); };
  });

  // Los contadores se mantienen con los eventos de mensajes, sin repetir chat_info.
  // Sin chat_info, Multimedia y Destacados salen de la base local.
  $effect(() => {
    const value = current;
    const target = jid;
    const unavailable = failed;
    counts = { media: null, starred: null };
    if (!value && !unavailable) return;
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
    if (value) follow({ media: value.media_count, starred: value.starred_count });
    else void loadLocalCounts(target).then(follow);
    return () => { alive = false; stop(); };
  });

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

<aside use:smoothWheel bind:this={panel} use:enterOnce={'panel'} aria-label="Información del chat"
  class="chat-info glass-panel flex h-full min-h-0 w-[320px] shrink-0 flex-col gap-gutter-md
    overflow-y-auto border-l p-gutter-md text-on-surface">
  {#if chatInfoPanel.person}
    {#key `${chatInfoPanel.person.chatJid}|${chatInfoPanel.person.jid}`}
      <PersonCard target={chatInfoPanel.person} />
    {/key}
  {:else}
  <section class="glass-card relative flex shrink-0 flex-col items-center gap-gutter-sm rounded-3xl p-gutter-md">
    <button bind:this={closeButton} type="button" onclick={closeChatInfo} aria-label="Cerrar información"
      title="Cerrar información"
      class="absolute right-2 top-2 inline-flex h-11 w-11 items-center justify-center rounded-full
        hover:bg-surface-container-high/50 focus-visible:outline-2 focus-visible:outline-primary">
      <Icon name="close" class="h-5 w-5" />
    </button>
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
    {#if subtitle}<p data-private class="font-body text-body-sm text-on-surface-variant">{subtitle}</p>{/if}
    {#key jid}<InfoActions {chat} />{/key}
  </section>

  {#if failed}
    <p role="alert" class="flex items-center justify-between gap-gutter-sm font-body text-body-sm text-error">
      <span>{chat.kind === 'direct' ? 'No se pudo cargar el teléfono.' : 'No se pudieron cargar los miembros.'}</span>
      <button type="button" onclick={() => (attempt += 1)}
        class="glass-button min-h-11 rounded-full px-gutter-md text-on-surface">Reintentar</button>
    </p>
  {:else if !current}
    <p role="status" class="text-center font-body text-body-sm text-on-surface-variant">Cargando…</p>
  {/if}
  {#if current?.about}
    <section aria-label="Info" class="glass-card rounded-3xl p-gutter-md">
      <p dir="auto" data-private class="select-text whitespace-pre-wrap break-words font-body text-body-md">{current.about}</p>
    </section>
  {/if}
  {#if current?.group}{#key jid}<GroupSections group={current.group} />{/key}{/if}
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
  {#if current?.group}
    {#key jid}
      <MemberList group={current.group} chatJid={jid} total={current.member_count ?? current.group.participants.length} />
    {/key}
  {/if}
  {#if current?.common_groups}<CommonGroups groups={current.common_groups} />{/if}
  {/if}
</aside>

<style>
  /* Flota encima del chat: casi opaco, porque el desenfoque anidado no tapa el texto de debajo. */
  @media (max-width: 1099.98px) {
    :global(html) aside.chat-info {
      position: absolute;
      inset: 0 0 0 auto;
      z-index: 30;
      max-width: 100%;
      background-color: color-mix(in srgb, var(--color-surface) 97%, transparent) !important;
      box-shadow: var(--glass-shadow-float);
    }
  }
</style>
