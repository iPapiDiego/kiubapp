<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { detectPlatform } from '../../../lib/platform';
  import { forwarding } from '../../../scripts/forward.svelte';
  import { messageSelection } from '../../../scripts/message-selection.svelte';
  import Icon from '../../ui/Icon.svelte';
  import { chatActions } from '../../../scripts/chat-actions.svelte';
  import DeleteDialog from './DeleteDialog.svelte';
  import ForwardDialog from './ForwardDialog.svelte';
  import InfoDialog from './InfoDialog.svelte';
  import PinDialog from './PinDialog.svelte';

  interface Props { chatJid: string | null; messages: Message[]; reply: Message | null; pinnedId: string | null }
  let { chatJid, messages, reply, pinnedId }: Props = $props();

  const privateReply = $derived(Boolean(reply && chatJid && reply.chat_jid !== chatJid));

  // Cambiar de chat limpia la selección y cierra los diálogos sin enviar nada.
  $effect(() => {
    const jid = chatJid;
    untrack(() => {
      messageSelection.clear();
      forwarding.close();
      chatActions.reset();
    });
  });
  $effect(() => chatActions.setPinned(pinnedId));
  $effect(() => {
    const list = messages;
    untrack(() => messageSelection.prune(list));
  });

  /** ⌘⇧S en macOS y Ctrl+Mayús+S en Linux entran o salen de la selección. */
  function shortcut(event: KeyboardEvent): void {
    const mac = detectPlatform() === 'macos';
    const modifier = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
    if (!chatJid || !modifier || !event.shiftKey || event.altKey || event.key.toLowerCase() !== 's') return;
    if (document.querySelector('dialog[open]') || document.querySelector<HTMLElement>('#chats-view')?.hidden) return;
    event.preventDefault();
    if (messageSelection.active(chatJid)) messageSelection.clear();
    else messageSelection.start(chatJid);
  }

  onMount(() => {
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  });
</script>

{#if forwarding.progress}
  <div class="glass-float mx-gutter-lg mb-gutter-xs flex items-center justify-between gap-gutter-sm
    rounded-2xl py-1 pl-gutter-md pr-gutter-xs font-body text-body-sm text-on-surface">
    <span role="status" class="min-w-0 flex-1">Reenviando {forwarding.progress.done} de {forwarding.progress.total}</span>
    <button type="button" onclick={() => forwarding.cancel()}
      class="min-h-9 shrink-0 rounded-full px-gutter-md font-label text-label-md text-primary
        hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-primary">Cancelar</button>
  </div>
{/if}
{#if forwarding.notice}
  <div
    role={forwarding.notice.error ? 'alert' : 'status'}
    class="mx-gutter-lg mb-gutter-xs flex items-center justify-between gap-gutter-sm rounded-2xl py-1
      pl-gutter-md pr-gutter-xs font-body text-body-sm
      {forwarding.notice.error ? 'bg-error-container text-on-error-container' : 'glass-float text-on-surface'}"
  >
    <span class="min-w-0 flex-1 text-pretty">{forwarding.notice.text}</span>
    <button type="button" aria-label="Descartar aviso" onclick={() => forwarding.dismiss()}
      class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full
        focus-visible:outline-2 focus-visible:outline-primary">
      <Icon name="close" class="h-4 w-4" />
    </button>
  </div>
{/if}
{#if privateReply}
  <p class="mx-gutter-lg mb-gutter-xs px-gutter-md font-body text-body-sm text-on-surface-variant">
    Respuesta privada: la cita del grupo solo acompaña a un mensaje de texto.
  </p>
{/if}
{#if forwarding.request}
  <ForwardDialog request={forwarding.request} />
{/if}
{#if chatActions.dialog?.type === 'delete'}
  <DeleteDialog messages={chatActions.dialog.messages} />
{:else if chatActions.dialog?.type === 'pin'}
  <PinDialog message={chatActions.dialog.message} />
{:else if chatActions.dialog?.type === 'info'}
  <InfoDialog message={chatActions.dialog.message} />
{/if}
