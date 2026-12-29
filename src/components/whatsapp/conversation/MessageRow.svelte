<script lang="ts">
  import type { Message } from '../../../types/wa';
  import type { ConversationRow } from '../../../scripts/conversation-rows';
  import { formatClock, messagePreview } from '../../../scripts/conversation-logic';
  import { authorName } from '../../../scripts/group-authors';
  import { enterRow } from '../../../scripts/message-motion';
  import { messageSelection } from '../../../scripts/message-selection.svelte';
  import Icon from '../../ui/Icon.svelte';
  import MessageBubble from './MessageBubble.svelte';
  import SystemMessageRow from './SystemMessageRow.svelte';

  interface Props {
    row: Extract<ConversationRow, { kind: 'message' }>;
    take: () => boolean | number;
    onreact: (message: Message, emoji: string) => void;
    onreply: (message: Message) => void;
    onstar: (message: Message) => void;
    onretry: (message: Message) => void;
    retrying: boolean;
    readOnly: boolean;
  }
  let { row, take, onreact, onreply, onstar, onretry, retrying, readOnly }: Props = $props();

  const items = $derived(row.group ?? [row.message]);
  const selecting = $derived(
    messageSelection.active(row.message.chat_jid)
      && row.message.kind !== 'deleted' && row.message.kind !== 'waiting' && row.message.kind !== 'system',
  );
  const checked = $derived(selecting && items.every((item) => messageSelection.has(item.id)));
  const summary = $derived([
    row.message.from_me ? 'Tú' : authorName(row.message),
    formatClock(row.message.timestamp),
    items.length > 1 ? `${items.length} fotos` : messagePreview(row.message),
  ].join(', '));

  /** Flechas para pasar de casilla; Tab sigue funcionando. */
  function onKey(event: KeyboardEvent): void {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const all = [...document.querySelectorAll<HTMLElement>('[data-select-row]')];
    all[all.indexOf(event.currentTarget as HTMLElement) + step]?.focus();
  }
</script>

<div
  use:enterRow={{ take, className: row.message.from_me ? 'msg-enter-out' : 'msg-enter-in' }}
  class="relative rounded-xl {selecting ? 'pl-10' : ''} {checked ? 'bg-primary/15' : ''}"
>
  {#if selecting}
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={summary}
      data-select-row
      onclick={() => messageSelection.toggle(items)}
      onkeydown={onKey}
      class="absolute inset-0 z-20 flex items-center rounded-xl pl-gutter-xs text-left
        focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
    >
      <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border-2
        {checked ? 'border-primary bg-primary text-on-primary' : 'border-outline bg-surface-container-lowest'}">
        {#if checked}<Icon name="check" class="h-4 w-4" />{/if}
      </span>
    </button>
  {/if}
  {#if row.message.kind === 'system'}
    <SystemMessageRow text={row.message.text} />
  {:else}
    <div inert={selecting}>
      <MessageBubble
        message={row.message}
        group={row.group}
        author={row.author}
        onreact={(emoji) => onreact(row.message, emoji)}
        {onreply}
        {onstar}
        {onretry}
        {retrying}
        {readOnly}
      />
    </div>
  {/if}
</div>
