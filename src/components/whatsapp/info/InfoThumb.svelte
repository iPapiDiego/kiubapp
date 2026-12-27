<script lang="ts">
  import { isTauriRuntime } from '../../../lib/platform';
  import { chatMediaViewer } from '../../../scripts/chat-media-viewer';
  import { fadeInOnce } from '../../../scripts/message-motion';
  import { cancelPhotoThumb, loadMessageThumb, peekPhotoThumb, requestPhotoThumb } from '../../../scripts/media-data';
  import { previewFor } from '../../../scripts/media-preview';
  import type { Message } from '../../../types/wa';
  import Icon from '../../ui/Icon.svelte';

  let { message }: { message: Message } = $props();
  const native = isTauriRuntime();
  let thumb = $state<string | null>(null);
  let real = $state<string | null>(null);
  // La foto real gana siempre a la miniatura incrustada; el efecto no lee `src`.
  const src = $derived(native ? (real ?? thumb) : previewFor(message));

  $effect(() => {
    const item = message;
    if (!isTauriRuntime()) return;
    let alive = true;
    thumb = null;
    real = null;
    const known = peekPhotoThumb(item);
    if (known) {
      real = known;
    } else {
      void loadMessageThumb(item.chat_jid, item.id).then((png) => { if (alive && png) thumb = png; });
      void requestPhotoThumb(item).then((url) => { if (alive && url) real = url; });
    }
    return () => { alive = false; cancelPhotoThumb(item); };
  });
</script>

<button type="button" data-private onclick={() => void chatMediaViewer.openMedia(message.chat_jid, message.id)}
  aria-label={message.kind === 'video' ? 'Ver video' : 'Ver foto'}
  class="relative aspect-[5/4] overflow-hidden rounded-xl bg-surface-container-high text-on-surface-variant
    focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
  {#if src}
    <img {src} alt="" loading="lazy" use:fadeInOnce={`info:${message.id}`} class="h-full w-full object-cover" />
  {:else}
    <Icon name="photo_library" class="mx-auto h-6 w-6" />
  {/if}
  {#if message.kind === 'video'}
    <span class="absolute bottom-1 left-1 rounded-full glass-tint p-1 text-on-surface">
      <Icon name="videocam" class="h-3.5 w-3.5" />
    </span>
  {/if}
</button>
