<script lang="ts">
  import type { WaCall } from '../../../types/wa';
  import { callLabel } from '../../../scripts/call-log';
  import { formatClock } from '../../../scripts/conversation-logic';
  import Icon from '../../ui/Icon.svelte';

  /** Registro de una llamada dentro del chat: no es un mensaje ni admite acciones. */
  let { call }: { call: WaCall } = $props();
</script>

<div class="flex justify-center">
  <span
    data-private
    class="glass-chip inline-flex items-center gap-gutter-xs rounded-full px-gutter-md
      py-gutter-xs font-label text-label-sm text-on-surface"
  >
    <Icon
      name={call.kind === 'video' ? 'videocam' : 'call'}
      class={call.direction === 'missed' ? 'h-4 w-4 text-error' : 'h-4 w-4 text-on-surface-variant'}
    />
    <span>{callLabel(call)}</span>
    <span class="text-on-surface-variant">{formatClock(call.timestamp)}</span>
  </span>
</div>
