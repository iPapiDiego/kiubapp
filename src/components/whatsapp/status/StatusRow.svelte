<script lang="ts">
  import type { WaStatusGroup } from '../../../types/wa';
  import { initialsFor } from '../../../scripts/chats-logic';
  import { statusGroupSummary } from '../../../scripts/status-logic';

  interface Props {
    group: WaStatusGroup;
    active: boolean;
    now: number;
    onselect: (jid: string) => void;
  }

  let { group, active, now, onselect }: Props = $props();
  const unviewed = $derived(group.items.some((item) => !item.viewed));
  const summary = $derived(statusGroupSummary(group, now));

  function rowClass(isActive: boolean): string {
    const base = 'flex w-full shrink-0 items-center gap-gutter-md rounded-lg p-gutter-md '
      + 'text-left transition-all duration-state-change';
    if (isActive) {
      return `${base} border border-glass-specular bg-surface-container-lowest/70 shadow-md `
        + 'ring-1 ring-glass-specular/50 backdrop-blur-xl';
    }
    return `${base} border border-transparent `
      + 'hover:border-glass-specular/70 hover:bg-surface-container-lowest/50';
  }
</script>

<button
  type="button"
  aria-pressed={active}
  onclick={() => onselect(group.jid)}
  class={rowClass(active)}
>
  <span
    class="shrink-0 rounded-full p-0.5 shadow-sm {unviewed
      ? 'bg-whatsapp-accent'
      : 'bg-outline-variant'}"
    aria-hidden="true"
  >
    <span
      class="flex h-12 w-12 items-center justify-center rounded-full border-2
        border-surface-container-lowest bg-primary-container font-title text-title-md
        text-on-primary-container">{initialsFor(group.name)}</span
    >
  </span>
  <span class="flex min-w-0 flex-1 flex-col">
    <span class="truncate font-title text-title-md text-on-surface">{group.name}</span>
    <span
      class="truncate text-body-sm
        {active ? 'text-primary' : 'text-on-surface-variant'}">{summary}</span
    >
  </span>
</button>
