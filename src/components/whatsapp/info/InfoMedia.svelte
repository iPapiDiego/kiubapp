<script lang="ts">
  import { listChatMedia } from '../../../scripts/chat-media-viewer';
  import { openChatMedia } from '../../../scripts/conversation-media-link';
  import type { Message } from '../../../types/wa';
  import { MEDIA_TILES, remainingMedia } from './chat-info-logic';
  import InfoThumb from './InfoThumb.svelte';

  let { jid, total }: { jid: string; total: number } = $props();
  let items = $state<Message[]>([]);
  const rest = $derived(remainingMedia(total, items.length));

  $effect(() => {
    const chatJid = jid;
    void total;
    let alive = true;
    void listChatMedia(chatJid, null, MEDIA_TILES)
      .then((page) => { if (alive) items = page.items.slice(0, MEDIA_TILES).map((item) => item.message); })
      .catch(() => { if (alive) items = []; });
    return () => { alive = false; };
  });
</script>

<section aria-labelledby="chat-info-media" class="glass-card rounded-3xl p-gutter-md">
  <div class="flex items-center justify-between gap-gutter-sm">
    <h3 id="chat-info-media" class="font-title text-title-md text-on-surface">Fotos y vídeos</h3>
    <button type="button" onclick={() => openChatMedia(jid)}
      class="min-h-11 rounded-full px-gutter-sm font-label text-label-md text-primary hover:underline
        focus-visible:outline-2 focus-visible:outline-primary">Ver todo ({total})</button>
  </div>
  {#if items.length}
    <div class="grid grid-cols-2 gap-gutter-xs">
      {#each items as message (message.id)}<InfoThumb {message} />{/each}
      {#if rest > 0}
        <button type="button" onclick={() => openChatMedia(jid)} aria-label={`Ver ${rest} archivos más`}
          class="flex aspect-[5/4] flex-col items-center justify-center rounded-xl bg-primary-container
            text-on-primary-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          <span class="font-title text-title-md">+{rest}</span>
          <span class="font-body text-body-sm">archivos</span>
        </button>
      {/if}
    </div>
  {/if}
</section>
