<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { requestMessageJump } from '../../../scripts/conversation-bus';
  import { openPerson } from '../../../scripts/chat-info-panel.svelte';
  import { mentionPerson } from '../../../scripts/mentions.svelte';
  import { mentionText } from '../../../scripts/mentions-logic';
  import { loadThumbnail } from '../../../scripts/conversation-media';
  import {
    QUOTED_UNAVAILABLE_TEXT,
    quotedBubbleContent,
    quotedPreviewContent,
    type QuotedTypeMeta,
  } from '../../../scripts/quoted-logic';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    senderName: string;
    preview: string;
    /** Mensaje citado completo (respuesta en el editor) para tipo y miniatura. */
    message?: Message | null;
    /** Resumen de la cita dentro de la burbuja (kind, has_thumb, available). */
    quoted?: Message['quoted'];
    /** Chat del mensaje que cita; necesario para pedir la miniatura nativa. */
    chatJid?: string;
    /** Id del original: convierte la cita en un botón que salta al mensaje. */
    quotedId?: string | null;
  }
  let {
    senderName,
    preview,
    message = null,
    quoted = null,
    chatJid = '',
    quotedId = null,
  }: Props = $props();

  const native = isTauriRuntime();
  let thumb = $state<string | null>(null);

  interface QuotedView {
    sender: string;
    type: QuotedTypeMeta | null;
    text: string;
    thumbnail: boolean;
    unavailable: boolean;
  }

  const content = $derived.by((): QuotedView => {
    const sender = mentionText(senderName.trim() || 'Mensaje', mentionPerson);
    if (message) {
      const base = quotedPreviewContent(message, preview);
      const text = base.text.trim();
      const unavailable = !base.type && !text && !base.thumbnail;
      return {
        sender,
        type: base.type,
        text: unavailable ? QUOTED_UNAVAILABLE_TEXT : base.text,
        thumbnail: base.thumbnail,
        unavailable,
      };
    }
    const source = quoted ?? { id: quotedId ?? '', sender_name: senderName, preview };
    return { sender, ...quotedBubbleContent(source) };
  });

  const shownText = $derived(mentionText(content.text, mentionPerson));
  const author = $derived(quotedId && quoted?.sender_jid ? quoted.sender_jid : '');

  const thumbTarget = $derived.by((): Message | null => {
    if (!content.thumbnail) return null;
    if (message) return message;
    if (native && !chatJid) return null;
    const source = quoted ?? { id: quotedId ?? '', sender_name: senderName, preview };
    const kind = source.kind && source.kind !== 'text' && source.kind !== 'deleted'
      ? source.kind
      : 'image';
    return {
      id: source.id,
      chat_jid: chatJid,
      sender_jid: '',
      sender_name: source.sender_name,
      from_me: false,
      timestamp: 0,
      kind,
      text: null,
      caption: source.preview ?? null,
      media: {
        mime: kind === 'video' ? 'video/mp4' : kind === 'sticker' ? 'image/webp' : 'image/jpeg',
        size: 0,
        duration_s: 0,
        file_name: '',
        has_thumb: true,
      },
      quoted: null,
      reactions: [],
      status: null,
      edited: false,
      starred: false,
    };
  });

  $effect(() => {
    const current = thumbTarget;
    thumb = null;
    if (!current) return;
    let alive = true;
    void loadThumbnail(native, current).then((source) => {
      if (alive && source) thumb = source;
    });
    return () => { alive = false; };
  });
</script>

{#snippet body()}
  {#if thumb}
    <img src={thumb} data-private alt="" class="quote-thumb" />
  {/if}
  <span data-private class="flex min-w-0 flex-1 flex-col gap-0.5">
    <span class="quote-sender truncate font-label text-primary">{content.sender}</span>
    {#if content.type}
      <span class="quote-line flex min-w-0 items-center gap-1 font-label">
        <Icon name={content.type.icon} class="h-3.5 w-3.5 shrink-0 text-primary" />
        <span class="shrink-0">{content.type.label}</span>
        {#if content.text}
          <span class="min-w-0 truncate font-body">· {shownText}</span>
        {/if}
      </span>
    {:else}
      <span class="quote-line truncate font-body {content.unavailable ? 'italic' : ''}">
        {shownText}
      </span>
    {/if}
  </span>
{/snippet}

{#snippet jump()}
  <button
    type="button"
    aria-label="Ir al mensaje citado"
    title="Ir al mensaje citado"
    onclick={() => quotedId && (chatJid ? requestMessageJump(quotedId, chatJid) : requestMessageJump(quotedId))}
    class="quote-frame quote-button"
  >
    {@render body()}
  </button>
{/snippet}

{#if quotedId && author}
  <!-- El nombre lleva su propio botón encima: no se pueden anidar. -->
  <div class="relative">
    {@render jump()}
    <button type="button" data-private class="quote-author {thumb ? 'with-thumb' : ''}" aria-label={`Ver ficha de ${content.sender}`}
      onclick={() => openPerson(author, content.sender, chatJid)}>{content.sender}</button>
  </div>
{:else if quotedId}
  {@render jump()}
{:else}
  <div class="quote-frame">
    {@render body()}
  </div>
{/if}

<style>
  .quote-frame {
    display: flex;
    width: 100%;
    align-items: stretch;
    gap: 8px;
    border-radius: 8px;
    border: 1px solid color-mix(in srgb, var(--color-primary) 28%, transparent);
    border-inline-start: 3px solid var(--color-primary);
    background-color: color-mix(in srgb, var(--color-primary) 12%, transparent);
    padding-block: 4px;
    padding-inline: 8px 10px;
    color: inherit;
    text-align: start;
  }

  .quote-button {
    cursor: pointer;
    transition: background-color 120ms ease-out;
  }

  .quote-button:hover {
    border-color: var(--color-primary);
    background-color: color-mix(in srgb, var(--color-primary) 18%, transparent);
  }

  /* Sobre la burbuja verde propia no se añade velo: el acento y el borde
     integran la cita y conservan el contraste AA del texto y del remitente. */
  :global(.glass-bubble-out) .quote-frame {
    background-color: transparent;
    border-color: color-mix(in srgb, var(--color-primary) 42%, transparent);
  }

  :global(.glass-bubble-out) .quote-button:hover {
    background-color: transparent;
    border-color: var(--color-primary);
  }

  .quote-button:focus-visible {
    outline: 2px solid var(--color-primary);
    outline-offset: 2px;
  }

  /* Invisible: solo recoge el clic y el foco sobre el nombre ya pintado. */
  .quote-author {
    position: absolute;
    inset-block-start: 5px;
    inset-inline-start: 12px;
    max-width: calc(100% - 22px);
    overflow: hidden;
    white-space: nowrap;
    color: transparent;
    cursor: pointer;
    font-size: calc(12px * var(--app-text-scale, 1));
    line-height: calc(14px * var(--app-text-scale, 1));
  }

  .quote-author.with-thumb {
    inset-inline-start: 60px;
  }

  .quote-author:hover {
    text-decoration: underline;
    text-decoration-color: var(--color-primary);
  }

  .quote-author:focus-visible {
    outline: 2px solid var(--color-primary);
  }

  .quote-thumb {
    height: 40px;
    width: 40px;
    flex-shrink: 0;
    border-radius: 6px;
    border: 1px solid color-mix(in srgb, var(--color-primary) 30%, transparent);
    object-fit: cover;
  }

  .quote-sender {
    font-size: calc(12px * var(--app-text-scale, 1));
    line-height: calc(14px * var(--app-text-scale, 1));
  }

  .quote-line {
    font-size: calc(12px * var(--app-text-scale, 1));
    line-height: calc(16px * var(--app-text-scale, 1));
  }

  @media (prefers-reduced-motion: reduce) {
    .quote-button {
      transition: none;
    }
  }
</style>
