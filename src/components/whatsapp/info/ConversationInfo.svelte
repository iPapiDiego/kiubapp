<script lang="ts">
  import { untrack } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import { chatInfoPanel } from '../../../scripts/chat-info-panel.svelte';
  import { getChatsStore } from '../../../scripts/chats-store.svelte';
  import { leaveAsGhost } from '../../../scripts/message-motion';
  import type { ChatSelection } from '../../../scripts/conversation-bus';
  import type { Chat } from '../../../types/wa';
  import ChatInfoPanel from './ChatInfoPanel.svelte';

  /** Monta el panel cuando está abierto para la conversación activa. */
  let { selection }: { selection: ChatSelection } = $props();
  const store = getChatsStore(isTauriRuntime());
  const chat = $derived<Chat>(store.findChat(selection.jid) ?? {
    jid: selection.jid, name: selection.name, kind: selection.kind, archived: selection.archived ?? false,
    last: null, unread: 0, pinned: false, muted: false, favorite: false,
  });
  const visible = $derived(chatInfoPanel.open && chatInfoPanel.jid === selection.jid);
  let host = $state<HTMLDivElement | null>(null);

  // Antes de desmontar: se copia el panel para que salga deslizándose.
  $effect.pre(() => {
    if (visible) return;
    untrack(() => {
      const panel = host?.querySelector<HTMLElement>('aside.chat-info:not([data-ghost])');
      if (panel) leaveAsGhost(panel);
    });
  });
</script>

<div bind:this={host} class="contents">
  {#if visible}
    <ChatInfoPanel {chat} />
  {/if}
</div>
