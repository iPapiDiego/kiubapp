<script lang="ts">
  import { onMount } from 'svelte';
  import { chatMediaViewer } from '../../../scripts/chat-media-viewer';
  import { closePerson } from '../../../scripts/chat-info-panel.svelte';
  import { officialCallError } from '../../../scripts/call-log';
  import { initialsFor } from '../../../scripts/chats-logic';
  import { openOfficialCall } from '../../../scripts/f5-data';
  import { chatInfoCache, personCache } from '../../../scripts/people-data';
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
  let showMessages = $state(false);
  let error = $state('');
  let backButton = $state<HTMLButtonElement>();
  const inGroup = $derived(target.chatJid.endsWith('@g.us'));
  const member = $derived(findMember(group, [target.jid, info?.jid, info?.alias]));
  const role = $derived(roleLabel(group, member));
  const me = $derived(member?.me ?? false);
  const phone = $derived(info?.phone ?? member?.phone ?? '');
  const name = $derived(me ? 'Tú' : info?.name || member?.name || target.name || 'Contacto sin nombre');
  const jid = $derived(info?.jid ?? target.jid);
  const BUTTON = 'glass-button flex min-h-11 items-center justify-center gap-gutter-sm rounded-full px-gutter-md '
    + 'font-label text-label-md text-on-surface focus-visible:outline-2 focus-visible:outline-primary';

  onMount(() => {
    let alive = true;
    backButton?.focus({ preventScroll: true });
    loadPanelPhoto(target.jid, (url, full) => {
      if (alive) { photo = url; large = full; }
    });
    personCache.get(target.jid).then((value) => { if (alive) info = value; }, () => { if (alive) failed = true; });
    // La misma petición (en caché) que usa la información del grupo.
    if (inGroup) {
      chatInfoCache.get(target.chatJid).then((value) => { if (alive) group = value.group ?? null; }, () => {});
    }
    const release = personCache.subscribe((key) => {
      if (key === null) { info = null; group = null; photo = null; closePerson(); }
    });
    return () => { alive = false; release(); };
  });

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
  {/if}
  {#if failed}
    <p role="alert" class="font-body text-body-sm text-error">No se pudieron cargar sus datos.</p>
  {:else if !info}
    <p role="status" class="font-body text-body-sm text-on-surface-variant">Cargando…</p>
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
{#if info && !me}<CommonGroups groups={info.common_groups} />{/if}
