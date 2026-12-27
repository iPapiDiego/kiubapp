<script lang="ts">
  import type { WaStatusGroup } from '../../../types/wa';
  import { loadChatAvatar, subscribeChatAvatar } from '../../../scripts/chat-avatar';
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
  let avatar = $state<string | null>(null);

  let avatarJid: string | null = null;
  $effect(() => {
    const jid = group.jid;
    if (jid !== avatarJid) {
      avatarJid = jid;
      avatar = null;
    }
    let activeLoad = true;
    const stop = subscribeChatAvatar(jid, (png) => {
      if (activeLoad) avatar = png;
    });
    void loadChatAvatar(jid);
    return () => {
      activeLoad = false;
      stop();
    };
  });

  function rowClass(isActive: boolean): string {
    const base = 'flex w-full shrink-0 items-center gap-gutter-md rounded-lg p-gutter-md '
      + 'text-left transition-all duration-state-change border ';
    if (isActive) {
      return `${base} glass-row-active ring-1 ring-inset ring-glass-specular/50`;
    }
    return `${base} border-transparent `
      + 'hover:border-glass-specular/70 hover:bg-surface-container-lowest/50';
  }
</script>

<button
  type="button"
  data-private
  aria-pressed={active}
  onclick={() => onselect(group.jid)}
  class={rowClass(active)}
>
  <span
    class="shrink-0 rounded-full p-0.5 shadow-sm {unviewed
      ? 'bg-whatsapp-accent'
      : 'bg-neutral-500'}"
    aria-hidden="true"
  >
    <span
      class="status-avatar flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border-2
        border-surface-container-lowest bg-primary-container font-title text-title-md
        text-on-primary-container">
      {#if avatar}
        <img src={avatar} alt="" class="h-full w-full object-cover" />
      {:else}
        {initialsFor(group.name)}
      {/if}
    </span>
  </span>
  <span class="flex min-w-0 flex-1 flex-col">
    <span class="truncate font-title text-title-md text-on-surface">{group.name}</span>
    <span
      class="truncate text-body-sm
        {active ? 'text-primary' : 'text-on-surface-variant'}">{summary}</span
    >
  </span>
</button>
