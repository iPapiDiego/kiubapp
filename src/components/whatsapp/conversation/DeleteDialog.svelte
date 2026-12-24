<script lang="ts">
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { canDeleteForEveryone, canDeleteForMe } from '../../../scripts/action-rules';
  import { chatActions } from '../../../scripts/chat-actions.svelte';
  import ActionModal from './ActionModal.svelte';

  let { messages }: { messages: Message[] } = $props();

  const BUTTON = 'min-h-10 rounded-full px-gutter-lg font-label text-label-md focus-visible:outline-2 '
    + 'focus-visible:outline-offset-2 focus-visible:outline-primary';

  const mine = $derived(messages.filter(canDeleteForMe));
  // «Para todos» solo si sirve para todo lo elegido: nunca a medias sin decirlo.
  const everyone = $derived(mine.length > 0
    && mine.every((message) => canDeleteForEveryone(message, chatActions.permissions.admin, Date.now() / 1000)));
  const others = $derived(mine.some((message) => !message.from_me));
  const checking = $derived(others && chatActions.permissionsPending(messages[0]?.chat_jid ?? ''));

  // Desde la selección no se abre ningún menú: el permiso se pide aquí, y solo
  // si hay mensajes ajenos.
  onMount(() => {
    const jid = messages[0]?.chat_jid;
    if (jid && others) void chatActions.loadPermissions(jid);
  });
</script>

<ActionModal title={mine.length === 1 ? '¿Eliminar 1 mensaje?' : `¿Eliminar ${mine.length} mensajes?`}>
  <p><strong>Para mí:</strong> se elimina en este equipo; en tu teléfono seguirá.</p>
  {#if everyone}
    <p>
      <strong>Para todos:</strong> se retira del chat y queda el aviso de mensaje eliminado.
      {others ? 'El grupo verá que lo eliminó un administrador.' : ''}
      Quien ya lo haya visto o guardado lo conserva.
    </p>
  {:else if checking}
    <p role="status" class="text-on-surface-variant">Comprobando si puedes eliminar para todos…</p>
  {:else}
    <p class="text-on-surface-variant">«Para todos» no está disponible: ha pasado el plazo, o no es tuyo y no administras el grupo.</p>
  {/if}
  <p class="text-error">No se puede deshacer.</p>
  {#snippet buttons()}
    <button type="button" data-autofocus class="{BUTTON} text-on-surface hover:bg-surface-container-high"
      onclick={() => chatActions.close()}>Cancelar</button>
    <button type="button" class="{BUTTON} bg-error-container text-on-error-container"
      onclick={() => void chatActions.remove(mine, 'me')}>Eliminar para mí</button>
    {#if everyone}
      <button type="button" class="{BUTTON} bg-error text-on-error"
        onclick={() => void chatActions.remove(mine, 'everyone')}>Eliminar para todos</button>
    {/if}
  {/snippet}
</ActionModal>
