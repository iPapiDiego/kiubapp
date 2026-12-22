<script lang="ts">
  import { isTauriRuntime } from '../../../lib/platform';
  import { chatInfoPanel } from '../../../scripts/chat-info-panel.svelte';
  import { getChatsStore } from '../../../scripts/chats-store.svelte';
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
</script>

{#if chatInfoPanel.open && chatInfoPanel.jid === selection.jid}
  <ChatInfoPanel {chat} />
{/if}
