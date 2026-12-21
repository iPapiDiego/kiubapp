<script lang="ts">
  import { isTauriRuntime } from '../../../lib/platform';
  import type { MediaSource, Message } from '../../../types/wa';
  import type { ChatMeta } from '../../../scripts/media-logic';
  import { chatNameFor } from '../../../scripts/media-logic';
  import { formatMediaTime } from '../../../scripts/media-format';
  import {
    loadMessageThumb,
    openChatInShell,
    openMediaSource,
    saveMediaAs,
  } from '../../../scripts/media-data';
  import { accountGeneration, revokeObjectUrl } from '../../../scripts/account-reset';

  import GalleryLightboxMedia from './GalleryLightboxMedia.svelte';

  interface Props {
    messages: Message[];
    index: number | null;
    chats: Record<string, ChatMeta>;
    now: number;
    onclose: () => void;
    onindex: (index: number) => void;
  }

  let { messages, index, chats, now, onclose, onindex }: Props = $props();

  const ICON = {
    close:
      'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 '
      + '17.59 19 19 17.59 13.41 12z',
    prev: 'M15.41 7.41 14 6l-6 6 6 6 1.41-1.41L10.83 12z',
    next: 'M8.59 16.59 10 18l6-6-6-6-1.41 1.41L13.17 12z',
  };
  const FOCUS_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'border border-outline-variant bg-surface-container-lowest/70 text-on-surface '
    + 'hover:bg-surface-container-high disabled:opacity-50';
  const ACTION = 'inline-flex min-h-9 items-center justify-center rounded-full px-gutter-lg '
    + 'py-gutter-xs font-label text-label-lg transition-colors duration-state-change '
    + 'disabled:opacity-50';

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let previousFocus: HTMLElement | null = null;
  let thumb = $state<string | null>(null);
  let source = $state<MediaSource | null>(null);
  let mediaLoading = $state(false);
  let busy = $state(false);
  let feedback = $state('');

  const total = $derived(messages.length);
  const message = $derived(index !== null ? (messages[index] ?? null) : null);
  const chatName = $derived(message ? chatNameFor(message, chats) : '');
  const time = $derived(message ? formatMediaTime(message.timestamp, now) : '');
  const title = $derived(message?.from_me ? 'Tú' : (message?.sender_name ?? ''));
  const isLink = $derived(message?.kind === 'text');
  const caption = $derived(message?.caption ?? (isLink ? '' : (message?.text ?? '')));
  const canSave = $derived(Boolean(message && message.kind !== 'text'));

  $effect(() => {
    const dialog = dialogEl;
    if (!dialog) return;
    if (message && !dialog.open) {
      previousFocus =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
    } else if (!message && dialog.open) {
      dialog.close();
      const target = previousFocus;
      previousFocus = null;
      queueMicrotask(() => target?.focus());
    }
  });

  $effect(() => {
    const current = message;
    thumb = null;
    source = null;
    mediaLoading = false;
    busy = false;
    feedback = '';
    if (!current || !isTauriRuntime()) return;
    let active = true;
    let loadedThumb: string | null = null;
    let loadedUrl: string | null = null;
    const generation = accountGeneration();
    const needsSource = current.kind === 'video' || current.kind === 'audio'
      || current.kind === 'voice';
    mediaLoading = needsSource;
    void loadMessageThumb(current.chat_jid, current.id).then((png) => {
      if (!active || generation !== accountGeneration()) {
        revokeObjectUrl(png);
        return;
      }
      if (png) {
        thumb = png;
        loadedThumb = png;
      }
    });
    void openMediaSource(current.chat_jid, current.id)
      .then((next) => {
        if (!active || generation !== accountGeneration()) {
          revokeObjectUrl(next?.url);
          return;
        }
        if (next) {
          source = next;
          loadedUrl = next.url;
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active && generation === accountGeneration()) mediaLoading = false;
      });
    return () => {
      active = false;
      revokeObjectUrl(loadedThumb);
      revokeObjectUrl(loadedUrl);
    };
  });

  function step(delta: number): void {
    if (index === null || total <= 1) return;
    onindex((index + delta + total) % total);
  }

  function handleKey(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      step(-1);
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      step(1);
    } else if (event.key === 'Home' && total > 0) {
      event.preventDefault();
      onindex(0);
    } else if (event.key === 'End' && total > 0) {
      event.preventDefault();
      onindex(total - 1);
    }
  }

  function backdropClick(event: MouseEvent): void {
    if (event.target === dialogEl) onclose();
  }

  async function save(): Promise<void> {
    const current = message;
    if (!current || busy) return;
    if (!isTauriRuntime()) {
      feedback = 'Guardar está disponible en la aplicación de escritorio.';
      return;
    }
    busy = true;
    feedback = '';
    const generation = accountGeneration();
    const ok = await saveMediaAs(current.chat_jid, current.id);
    if (generation !== accountGeneration() || message?.id !== current.id) return;
    busy = false;
    feedback = ok ? 'Archivo guardado.' : 'No se pudo guardar el archivo.';
  }

  function openChat(): void {
    const current = message;
    if (!current) return;
    onclose();
    openChatInShell(current.chat_jid);
  }
</script>

<dialog
  bind:this={dialogEl}
  aria-labelledby="gallery-lightbox-title"
  aria-modal="true"
  oncancel={(event) => {
    event.preventDefault();
    onclose();
  }}
  onclick={backdropClick}
  onkeydown={handleKey}
  class="m-auto max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border
    border-glass-specular/90 bg-surface-container-lowest p-0 text-on-surface shadow-2xl
    backdrop:bg-scrim/60"
>
  {#if message}
    <div class="flex flex-col">
      <header
        class="flex items-start justify-between gap-gutter-md border-b border-glass-specular/70
          px-gutter-lg py-gutter-md"
      >
        <div class="min-w-0">
          <h2
            id="gallery-lightbox-title"
            class="truncate font-title text-title-lg text-on-surface"
          >
            {title || chatName}
          </h2>
          <p class="truncate text-body-sm text-on-surface-variant">{chatName} · {time}</p>
        </div>
        <button type="button" aria-label="Cerrar visor" onclick={onclose} class={FOCUS_BUTTON}>
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.close} />
          </svg>
        </button>
      </header>

      <GalleryLightboxMedia {message} {thumb} {source} {caption} loading={mediaLoading} />

      <footer
        class="flex flex-col gap-gutter-sm border-t border-glass-specular/70 px-gutter-lg
          py-gutter-md"
      >
        {#if caption && !isLink}
          <p class="text-body-md text-on-surface">{caption}</p>
        {/if}
        <div class="flex flex-wrap items-center justify-between gap-gutter-sm">
          <div class="flex items-center gap-gutter-sm">
            {#if total > 1}
              <button
                type="button"
                aria-label="Archivo anterior"
                onclick={() => step(-1)}
                class={FOCUS_BUTTON}
              >
                <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d={ICON.prev} />
                </svg>
              </button>
              <span class="font-mono text-mono-sm tabular-nums text-on-surface-variant">
                {(index ?? 0) + 1} / {total}
              </span>
              <button
                type="button"
                aria-label="Archivo siguiente"
                onclick={() => step(1)}
                class={FOCUS_BUTTON}
              >
                <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d={ICON.next} />
                </svg>
              </button>
            {/if}
          </div>
          <div class="flex items-center gap-gutter-sm">
            {#if canSave}
              <button
                type="button"
                onclick={save}
                disabled={busy}
                class="{ACTION} border border-outline text-on-surface
                  hover:bg-surface-container-high"
              >
                {busy ? 'Guardando…' : 'Guardar'}
              </button>
            {/if}
            <button
              type="button"
              onclick={openChat}
              class="{ACTION} bg-primary text-on-primary hover:opacity-95"
            >
              Abrir en chat
            </button>
          </div>
        </div>
        <p role="status" aria-live="polite" class="min-h-5 text-body-sm text-on-surface-variant">
          {feedback}
        </p>
      </footer>
    </div>
  {/if}
</dialog>
