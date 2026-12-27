<script lang="ts">
  import { isTauriRuntime } from '../../../lib/platform';
  import { loadChatAvatar, subscribeChatAvatar } from '../../../scripts/chat-avatar';
  import { initialsFor } from '../../../scripts/chats-logic';

  interface Props {
    jid: string;
    name: string;
    group: boolean;
    size?: 'md' | 'sm';
  }

  let { jid, name, group, size = 'md' }: Props = $props();

  let root = $state<HTMLSpanElement | null>(null);
  let avatar = $state<string | null>(null);
  let lastJid = '';

  $effect(() => {
    const currentJid = jid;
    if (currentJid !== lastJid) {
      lastJid = currentJid;
      avatar = null;
    }
    if (!isTauriRuntime() || !currentJid || !root) return;
    let active = true;
    let requested = false;
    let observer: IntersectionObserver | null = null;
    const stop = subscribeChatAvatar(currentJid, (png) => {
      if (active) avatar = png;
    });
    const request = (): void => {
      if (requested) return;
      requested = true;
      observer?.disconnect();
      void loadChatAvatar(currentJid);
    };
    if (typeof IntersectionObserver === 'undefined') {
      request();
      return () => {
        active = false;
        stop();
      };
    }
    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) request();
      },
      { rootMargin: '120px' },
    );
    observer.observe(root);
    return () => {
      active = false;
      stop();
      observer?.disconnect();
    };
  });
</script>

<span
  bind:this={root}
  data-private
  class="flex {size === 'sm' ? 'h-11 w-11' : 'h-12 w-12'} shrink-0 items-center justify-center
    overflow-hidden rounded-full border-2 border-glass-specular/90 font-title text-title-md
    shadow-sm {group
      ? 'bg-primary-container text-on-primary-container'
      : 'bg-secondary-container text-on-secondary-container'}"
  aria-hidden="true"
>
  {#if avatar}
    <img src={avatar} alt="" decoding="async" class="h-full w-full object-cover" />
  {:else}
    {initialsFor(name)}
  {/if}
</span>
