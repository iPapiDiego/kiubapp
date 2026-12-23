<script lang="ts">
  import { untrack } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import { openRichLink } from '../../../scripts/conversation-links';
  import { loadThumbnail } from '../../../scripts/conversation-media';
  import type { LinkPreview, Message } from '../../../types/wa';

  interface Props {
    message: Message;
    link: LinkPreview;
  }
  let { message, link }: Props = $props();

  let thumb = $state<string | null>(null);
  // Cambia al editar la tarjeta, no con reacciones ni acuses.
  const thumbKey = $derived(link.has_thumb ? `${message.id}|${link.url}|${link.title}` : '');

  $effect(() => {
    const key = thumbKey;
    thumb = null;
    if (!key) return;
    let alive = true;
    void loadThumbnail(isTauriRuntime(), untrack(() => message), key).then((value) => {
      if (alive) thumb = value;
    });
    return () => (alive = false);
  });

  function open(event: MouseEvent): void {
    event.preventDefault();
    void openRichLink(link.url);
  }
</script>

<a href={link.url} onclick={open} class="link-card flex w-[320px] max-w-full items-center gap-gutter-sm overflow-hidden
  rounded-lg border border-outline-variant bg-surface-container-high p-gutter-sm text-left no-underline
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
  {#if link.has_thumb}
    <!-- La caja está reservada: la imagen no cambia el alto al llegar. -->
    <span class="h-16 w-16 shrink-0 overflow-hidden rounded-md bg-surface-container-highest">
      {#if thumb}<img src={thumb} alt="" class="h-full w-full object-cover" />{/if}
    </span>
  {/if}
  <span class="flex min-w-0 flex-1 flex-col">
    <span dir="auto" class="title line-clamp-2 break-words font-label font-semibold text-on-surface">{link.title}</span>
    {#if link.description}
      <span dir="auto" class="detail line-clamp-2 break-words font-body text-on-surface-variant">{link.description}</span>
    {/if}
    <!-- El dominio nunca se recorta: un final oculto podría engañar. -->
    <span dir="ltr" class="detail break-all font-body text-on-surface-variant">{link.domain}</span>
  </span>
</a>

<style>
  .title {
    font-size: calc(13px * var(--app-text-scale, 1));
    line-height: calc(18px * var(--app-text-scale, 1));
  }

  .detail {
    font-size: calc(12px * var(--app-text-scale, 1));
    line-height: calc(16px * var(--app-text-scale, 1));
  }
</style>
