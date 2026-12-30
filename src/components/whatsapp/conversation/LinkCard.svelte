<script lang="ts">
  import { untrack } from 'svelte';
  import { linkCardLayout } from '../../../scripts/link-preview-logic';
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
  const thumbKey = $derived(link.has_thumb ? `${message.chat_jid}|${message.id}|${link.url}|${link.title}` : '');
  const embeddedThumb = $derived(link.thumb ?? null);
  // C8: los textos se leen normales aunque se guardaran con letras de ancho completo.
  const title = $derived(link.title.normalize('NFKC'));
  const description = $derived(link.description.normalize('NFKC'));

  $effect(() => {
    const key = thumbKey;
    const embedded = embeddedThumb;
    thumb = embedded;
    if (!key || embedded) return;
    let alive = true;
    void loadThumbnail(isTauriRuntime(), untrack(() => message), key).then((value) => {
      if (alive) thumb = value;
    });
    return () => (alive = false);
  });

  const large = $derived(linkCardLayout(link.width ?? 0, link.height ?? 0) === 'large');

  function open(event: MouseEvent): void {
    event.preventDefault();
    void openRichLink(link.url);
  }
</script>

<a href={link.url} onclick={open} data-private class="link-card flex w-full min-w-0 max-w-[340px] gap-gutter-sm overflow-hidden {large ? 'flex-col items-stretch' : 'items-center'}
  rounded-lg border p-gutter-sm text-left no-underline
  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
  {#if link.has_thumb}
    <!-- La caja está reservada: la imagen no cambia el alto al llegar. -->
    <span class="link-thumb shrink-0 overflow-hidden rounded-md {large ? 'h-40 w-full' : 'h-16 w-16'}">
      {#if thumb}<img src={thumb} alt="" class="h-full w-full object-cover" />{/if}
    </span>
  {/if}
  <span class="flex min-w-0 flex-1 flex-col">
    <span dir="auto" class="title line-clamp-2 break-words font-label font-semibold text-on-surface">{title}</span>
    {#if description}
      <span dir="auto" class="detail line-clamp-2 break-words font-body text-on-surface-variant">{description}</span>
    {/if}
    <!-- El dominio nunca se normaliza ni se recorta: un final oculto podría engañar. -->
    <span dir="ltr" class="detail break-all font-body text-on-surface-variant">{link.domain}</span>
  </span>
</a>

<style>
  /* Misma superficie teñida que la cita de un mensaje: sigue el tema y el acento. */
  .link-card {
    background-color: color-mix(in srgb, var(--color-primary) 12%, transparent);
    border-color: color-mix(in srgb, var(--color-primary) 28%, transparent);
  }

  .link-thumb {
    background-color: color-mix(in srgb, var(--color-on-surface) 10%, transparent);
  }

  .title {
    font-size: calc(13px * var(--app-text-scale, 1));
    line-height: calc(18px * var(--app-text-scale, 1));
  }

  .detail {
    font-size: calc(12px * var(--app-text-scale, 1));
    line-height: calc(16px * var(--app-text-scale, 1));
  }
</style>
