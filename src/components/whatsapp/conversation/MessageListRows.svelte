<script lang="ts">
  import type { Message } from '../../../types/wa';
  import type { ConversationRow } from '../../../scripts/conversation-rows';
  import { measureKey } from '../../../scripts/group-authors';
  import { enterRow, type TypingPhase } from '../../../scripts/message-motion';
  import MessageRow from './MessageRow.svelte';
  import TypingRow from './TypingRow.svelte';
  import CallRow from './CallRow.svelte';

  interface RowMotion {
    take(ids: readonly string[]): boolean;
    enter(ids: readonly string[]): number | false;
  }
  interface Props {
    rows: ConversationRow[];
    total: number;
    baseY: number;
    measure: (node: HTMLElement, key: string) => { update(next: string): void; destroy(): void };
    highlightKey: string | null;
    motion: RowMotion;
    typingLabel: string;
    typingPhase: TypingPhase;
    onreact: (message: Message, emoji: string) => void;
    onreply: (message: Message) => void;
    onstar: (message: Message) => void;
    onretrymessage: (message: Message) => void;
    isRetrying: (message: Message) => boolean;
    readOnly: boolean;
  }
  let {
    rows, total, baseY, measure, highlightKey, motion, typingLabel, typingPhase,
    onreact, onreply, onstar, onretrymessage, isRetrying, readOnly,
  }: Props = $props();
</script>

<div class="relative w-full" style={`height: ${total}px`}>
  <div
    class="absolute inset-x-0 flex flex-col"
    style={`transform: translateY(${baseY}px)`}
  >
    {#each rows as row (row.key)}
      <div
        use:measure={measureKey(row)}
        data-jump-target={highlightKey === row.key ? 'true' : undefined}
        class="shrink-0 pb-[4px]"
      >
        {#if row.kind === 'day'}
          <div class="flex justify-center">
            <span
              data-private
              class="glass-chip rounded-full px-gutter-md py-gutter-xs font-label
                text-label-sm text-on-surface"
            >{row.label}</span>
          </div>
        {:else if row.kind === 'typing'}
          <div use:enterRow={{ take: () => motion.take(['typing']), className: 'msg-enter-in' }}>
            <TypingRow text={typingLabel} leaving={typingPhase === 'leaving'} />
          </div>
        {:else if row.kind === 'call'}
          <CallRow call={row.call} />
        {:else}
          <MessageRow
            {row}
            take={() => motion.enter((row.group ?? [row.message]).map((item) => item.id))}
            {onreact}
            {onreply}
            {onstar}
            onretry={onretrymessage}
            retrying={isRetrying(row.message)}
            {readOnly}
          />
        {/if}
      </div>
    {/each}
  </div>
</div>
