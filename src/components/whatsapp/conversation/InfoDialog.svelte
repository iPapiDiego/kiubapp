<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import type { MessageInfo } from '../../../types/message-actions';
  import { chatActions } from '../../../scripts/chat-actions.svelte';
  import { infoSections, infoTime, loadMessageInfo } from '../../../scripts/message-info';
  import ActionModal from './ActionModal.svelte';

  let { message }: { message: Message } = $props();

  let info = $state.raw<MessageInfo | null>(null);
  let failed = $state(false);
  const sections = $derived(info ? infoSections(info) : []);

  onMount(() => {
    loadMessageInfo(message).then((next) => { info = next; }).catch(() => { failed = true; });
  });
</script>

<ActionModal title="Info. del mensaje">
  {#if failed}
    <p role="alert" class="text-error">No se pudo consultar la información.</p>
  {:else if !info}
    <p role="status">Cargando…</p>
  {:else}
    <p data-private><strong>Enviado:</strong> {infoTime(info.sent_at)}</p>
    {#if info.entries.length === 0}
      <p class="text-on-surface-variant">
        {info.complete
          ? 'Todavía no hay entregas ni lecturas.'
          : 'No hay datos: este mensaje es anterior a que se guardaran en este equipo.'}
      </p>
    {:else}
      {#if !info.complete}
        <p class="text-on-surface-variant">El mensaje es anterior a que se guardaran estos datos: puede faltar alguno.</p>
      {/if}
      {#each sections as section (section.title)}
        <section aria-label={section.title}>
          <p class="font-label text-primary">{section.title}{info.group ? ` (${section.rows.length})` : ''}</p>
          <dl class="m-0" data-private>
            {#each section.rows as row, index (index)}
              <div class="flex flex-wrap justify-between gap-x-gutter-md py-0.5">
                <dt class="min-w-0 truncate" dir="auto">{row.name}</dt>
                <dd class="m-0 text-on-surface-variant">{infoTime(row.at)}</dd>
              </div>
            {:else}
              <div><dd class="m-0 text-on-surface-variant">Nadie todavía</dd></div>
            {/each}
          </dl>
        </section>
      {/each}
    {/if}
    {#if info.read_hidden}
      <p class="text-on-surface-variant">
        Tienes las confirmaciones de lectura desactivadas: en chats de dos personas no se muestra la hora de lectura.
      </p>
    {/if}
  {/if}
  {#snippet buttons()}
    <button type="button" data-autofocus class="min-h-10 rounded-full bg-primary px-gutter-lg font-label
      text-label-md text-on-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      onclick={() => chatActions.close()}>Cerrar</button>
  {/snippet}
</ActionModal>
