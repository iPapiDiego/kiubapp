<script lang="ts">
  import { createdLine } from '../../../scripts/people-logic';
  import type { GroupDetails } from '../../../types/people';
  import Icon from '../../ui/Icon.svelte';
  import RichText from '../conversation/RichText.svelte';
  import { openChatByJid, PRESSABLE, ROW } from './panel-actions';

  let { group }: { group: GroupDetails } = $props();
  let expanded = $state(false);
  const long = $derived(group.description.length > 140 || group.description.split('\n').length > 3);
  const created = $derived(createdLine(group));
  const TEXT = 'px-gutter-sm font-body text-body-sm text-on-surface-variant';
</script>

<section aria-label="Descripción del grupo" class="glass-card flex flex-col gap-gutter-xs rounded-3xl p-gutter-md">
  {#if group.description}
    <div id="group-description" dir="auto" data-private class="break-words font-body text-body-md text-on-surface
      {long && !expanded ? 'line-clamp-3' : ''}">
      <RichText text={group.description} />
    </div>
    {#if long}
      <button type="button" aria-expanded={expanded} aria-controls="group-description"
        onclick={() => (expanded = !expanded)}
        class="min-h-11 self-start rounded-full px-gutter-sm font-label text-label-md text-primary hover:underline
          focus-visible:outline-2 focus-visible:outline-primary">{expanded ? 'Ver menos' : 'Ver más'}</button>
    {/if}
  {:else}
    <p class="font-body text-body-sm text-on-surface-variant">Sin descripción</p>
  {/if}
  {#if created}<p data-private class="font-body text-body-sm text-on-surface-variant">{created}</p>{/if}
</section>

<section aria-label="Ajustes del grupo" class="glass-card flex flex-col gap-gutter-xs rounded-3xl p-gutter-sm">
  {#if group.community}
    <button type="button" class={ROW + PRESSABLE}
      onclick={() => group.community && openChatByJid(group.community.jid, group.community.name)}>
      <Icon name="groups" class="h-5 w-5 shrink-0 text-primary" />
      <span data-private class="min-w-0 flex-1 break-words">Comunidad: {group.community.name}</span>
    </button>
  {/if}
  <p class={TEXT}>Envían mensajes: {group.admins_only_send ? 'solo administradores' : 'todos los miembros'}</p>
  <p class={TEXT}>Editan la información: {group.admins_only_edit ? 'solo administradores' : 'todos los miembros'}</p>
</section>
