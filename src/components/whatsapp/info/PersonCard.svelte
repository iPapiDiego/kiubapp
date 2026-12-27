<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { chatMediaViewer } from '../../../scripts/chat-media-viewer';
  import { closePerson } from '../../../scripts/chat-info-panel.svelte';
  import { officialCallError } from '../../../scripts/call-log';
  import { initialsFor } from '../../../scripts/chats-logic';
  import { openOfficialCall } from '../../../scripts/f5-data';
  import { chatInfoCache, personCache, requestChatInfo, requestPersonInfo } from '../../../scripts/people-data';
  import { findMember, roleLabel } from '../../../scripts/people-logic';
  import type { GroupDetails, PersonInfo, PersonTarget } from '../../../types/people';
  import Icon from '../../ui/Icon.svelte';
  import CommonGroups from './CommonGroups.svelte';
  import { openChatByJid } from './panel-actions';
  import { loadPanelPhoto } from './panel-data';
  import SenderMessages from './SenderMessages.svelte';

  let { target }: { target: PersonTarget } = $props();
  let info = $state<PersonInfo | null>(null);
  let group = $state<GroupDetails | null>(null);
  let photo = $state<string | null>(null);
  let large = $state(false);
  let failed = $state(false);
  let networkFailed = $state(false);
  let attempt = $state(0);
  let showMessages = $state(false);
  let error = $state('');
  let backButton = $state<HTMLButtonElement>();
  let lastRequestJid: string | null = null;
  const inGroup = $derived(target.chatJid.endsWith('@g.us'));
  const member = $derived(findMember(group, [target.jid, info?.jid, info?.alias]));
  const role = $derived(roleLabel(group, member));
  const me = $derived(member?.me ?? false);
  const phone = $derived(info?.phone ?? member?.phone ?? '');
  const name = $derived(me ? 'Tú' : info?.name || member?.name || target.name || 'Contacto sin nombre');
  const jid = $derived(info?.jid ?? target.jid);
  const BUTTON = 'glass-button flex min-h-11 items-center justify-center gap-gutter-sm rounded-full px-gutter-md '
    + 'font-label text-label-md text-on-surface focus-visible:outline-2 focus-visible:outline-primary';

  // Ficha local primero (nombre, teléfono y grupos en común) y la red detrás.
  $effect(() => {
    const targetJid = target.jid;
    if (attempt < 0) return;
    let alive = true;
    const first = lastRequestJid !== targetJid;
    lastRequestJid = targetJid;
    if (first) info = null;
    failed = false;
    networkFailed = false;
    const cancel = untrack(() => requestPersonInfo(targetJid, {
      update: (value, stage, definitive) => {
        if (!alive) return;
        info = value;
        if (stage === 'full' && definitive) networkFailed = false;
      },
      fail: (stage) => {
        if (!alive) return;
        if (stage === 'local' && !personCache.peek(targetJid)) failed = true;
        else networkFailed = true;
      },
    }, { local: first }));
    return () => { alive = false; cancel(); };
  });

  // La misma caché que usa la información del grupo; si ya está completa no se vuelve a pedir.
  $effect(() => {
    if (!inGroup) { group = null; return; }
    const chatJid = target.chatJid;
    let alive = true;
    const cached = chatInfoCache.peek(chatJid);
    if (cached?.jid === chatJid) {
      group = cached.group ?? null;
      if (cached.partial !== true) return () => { alive = false; };
    }
    const cancel = untrack(() => requestChatInfo(chatJid, {
      update: (value) => {
        if (alive && value.jid === chatJid) group = value.group ?? group;
      },
      fail: () => {},
    }, { local: false }));
    return () => { alive = false; cancel(); };
  });

  onMount(() => {
    let alive = true;
    backButton?.focus({ preventScroll: true });
    const cancelPhoto = loadPanelPhoto(target.jid, (url, full) => {
      if (alive) { photo = url || null; large = full && Boolean(url); }
    });
    const release = personCache.subscribe((key) => {
      if (key === null) {
        info = null;
        group = null;
        photo = null;
        lastRequestJid = null;
        closePerson();
      }
    });
    return () => { alive = false; cancelPhoto(); release(); };
  });

  function retry(): void {
    attempt += 1;
  }

  async function call(): Promise<void> {
    error = '';
    try {
      await openOfficialCall();
    } catch (reason) {
      error = officialCallError(reason);
    }
  }
</script>

<button bind:this={backButton} type="button" onclick={closePerson} class="{BUTTON} self-start">
  <Icon name="chevron_right" class="h-4 w-4 rotate-180" />{inGroup ? 'Volver al grupo' : 'Volver al chat'}
</button>
<section aria-label={`Ficha de ${name}`} class="glass-card flex flex-col items-center gap-gutter-sm rounded-3xl p-gutter-md">
  {#if photo && large}
    <button type="button" aria-label="Ver foto" onclick={() => void chatMediaViewer.openPhoto(target.jid, name)}
      class="h-28 w-28 overflow-hidden rounded-full border-2 border-glass-specular
        focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
      <img data-private src={photo} alt="" class="h-full w-full object-cover" />
    </button>
  {:else if photo}
    <img data-private src={photo} alt="" class="h-28 w-28 rounded-full border-2 border-glass-specular object-cover" />
  {:else}
    <div data-private aria-hidden="true" class="flex h-28 w-28 items-center justify-center rounded-full
      bg-secondary-container font-title text-title-lg text-on-secondary-container">{initialsFor(name)}</div>
  {/if}
  <h2 dir="auto" data-private class="max-w-full break-words text-center font-title text-title-lg">{name}</h2>
  {#if phone && phone !== name}<p data-private class="select-text font-body text-body-sm text-on-surface-variant">{phone}</p>{/if}
  {#if role}<p data-private class="rounded-full bg-primary-container px-gutter-md font-label text-label-md text-on-primary-container">{role}</p>{/if}
  {#if info?.about}
    <p dir="auto" data-private class="max-w-full select-text whitespace-pre-wrap break-words text-center font-body text-body-md">
      <span class="sr-only">Info: </span>{info?.about}</p>
  {:else if info?.partial && !networkFailed}
    <p role="status" class="font-body text-body-sm text-on-surface-variant">Cargando información…</p>
  {/if}
  {#if failed}
    <p role="alert" class="flex items-center gap-gutter-sm font-body text-body-sm text-error">
      <span>No se pudieron cargar sus datos.</span>
      <button type="button" onclick={retry} aria-label="Reintentar"
        class="min-h-9 shrink-0 rounded-full px-gutter-sm font-label text-label-sm text-primary hover:underline
          focus-visible:outline-2 focus-visible:outline-primary">Reintentar</button>
    </p>
  {:else if !info}
    <p role="status" class="font-body text-body-sm text-on-surface-variant">Cargando…</p>
  {/if}
  {#if networkFailed && !failed}
    <p role="status" class="flex items-center gap-gutter-sm font-body text-body-sm text-on-surface-variant">
      <span>No se pudo actualizar la información.</span>
      <button type="button" onclick={retry} aria-label="Reintentar"
        class="min-h-9 shrink-0 rounded-full px-gutter-sm font-label text-label-sm text-primary hover:underline
          focus-visible:outline-2 focus-visible:outline-primary">Reintentar</button>
    </p>
  {/if}
</section>

<div class="flex flex-col gap-gutter-xs">
  {#if !me}
    <button type="button" class={BUTTON} onclick={() => openChatByJid(jid, name)}>
      <Icon name="chat" class="h-5 w-5 text-primary" />Enviar mensaje
    </button>
    <button type="button" class={BUTTON} onclick={() => void call()}>
      <Icon name="call" class="h-5 w-5 text-primary" />Llamar
    </button>
  {/if}
  {#if inGroup}
    <button type="button" class={BUTTON} aria-expanded={showMessages} onclick={() => (showMessages = !showMessages)}>
      <Icon name="search" class="h-5 w-5 text-primary" />Ver sus mensajes en este grupo
    </button>
  {/if}
  {#if error}<p role="alert" class="text-center font-body text-body-sm text-error">{error}</p>{/if}
</div>

{#if showMessages}<SenderMessages chatJid={target.chatJid} sender={jid} />{/if}
{#if info && !me && !info.partial}
  <CommonGroups groups={info.common_groups} />
{:else if info?.partial && !me && !networkFailed}
  <section aria-label="Grupos en común" aria-busy="true" data-partial
    class="glass-card rounded-3xl p-gutter-sm">
    <p role="status" class="px-gutter-sm font-body text-body-sm text-on-surface-variant">Cargando grupos en común…</p>
  </section>
{/if}
