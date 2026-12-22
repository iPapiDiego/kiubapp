<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { DroppedFile, Message } from '../../../types/wa';
  import { messagePreview } from '../../../scripts/conversation-logic';
  import { type SendKind } from '../../../scripts/conversation-media';
  import type { VoiceRecorderController } from '../../../scripts/voice-recorder.svelte';
  import ComposerMenu from './ComposerMenu.svelte';
  import DroppedBar from './DroppedBar.svelte';
  import EmojiPicker from './EmojiPicker.svelte';
  import QuotedPreview from './QuotedPreview.svelte';
  import VoiceRecorder from './VoiceRecorder.svelte';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    initialDraft?: string;
    reply?: Message | null;
    droppedFiles?: DroppedFile[];
    voice: VoiceRecorderController;
    onchange: (value: string) => void;
    onsend: (text: string) => void;
    onsendmedia: (kind: SendKind) => Promise<boolean>;
    onsenddropped?: (kind: SendKind) => Promise<boolean>;
    ondismissdropped?: () => void;
    ontyping: (typing: boolean) => void;
    oncancelreply: () => void;
  }
  let {
    initialDraft = '',
    reply = null,
    droppedFiles = [],
    voice,
    onchange,
    onsend,
    onsendmedia,
    onsenddropped,
    ondismissdropped,
    ontyping,
    oncancelreply,
  }: Props = $props();

  const DISABLED = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'text-on-surface-variant transition-colors duration-state-change hover:text-on-surface '
    + 'disabled:cursor-default';
  const EMOJI_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'text-on-surface-variant transition-colors duration-state-change '
    + 'hover:bg-surface-container-lowest/70 hover:text-on-surface';
  const ATTACH_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center '
    + 'rounded-full text-on-surface';

  let text = $state(initialDraft);
  let emojiOpen = $state(false);
  let mediaOpen = $state(false);
  let mediaBusy = $state(false);
  let textarea = $state<HTMLTextAreaElement | null>(null);
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  let typingSent = false;
  let wasVoiceActive = false;
  let lastReplyId: string | null = null;

  const hasText = $derived(text.trim().length > 0);

  // Al responder, lleva el foco al editor sin tocar el borrador y con el cursor al final.
  $effect(() => {
    const id = reply?.id ?? null;
    if (id === lastReplyId) return;
    lastReplyId = id;
    if (!id) return;
    void tick().then(() => {
      const area = textarea;
      if (!area || voice.active) return;
      area.focus();
      const end = area.value.length;
      area.setSelectionRange(end, end);
      area.scrollTop = area.scrollHeight;
    });
  });

  $effect(() => {
    const active = voice.active;
    if (wasVoiceActive && !active) {
      wasVoiceActive = false;
      emojiOpen = false;
      mediaOpen = false;
      void tick().then(() => {
        if (!voice.active) textarea?.focus();
      });
      return;
    }
    wasVoiceActive = active;
  });

  function resetTimers(): void {
    if (startTimer) clearTimeout(startTimer);
    if (stopTimer) clearTimeout(stopTimer);
    startTimer = undefined;
    stopTimer = undefined;
  }

  function endTyping(): void {
    resetTimers();
    if (typingSent) {
      typingSent = false;
      ontyping(false);
    }
  }

  function autosize(): void {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(120, textarea.scrollHeight)}px`;
  }

  function handleInput(): void {
    onchange(text);
    autosize();
    resetTimers();
    if (!text.trim()) {
      if (typingSent) {
        typingSent = false;
        ontyping(false);
      }
      return;
    }
    if (!typingSent) {
      startTimer = setTimeout(() => {
        typingSent = true;
        ontyping(true);
      }, 250);
    }
    stopTimer = setTimeout(() => {
      stopTimer = undefined;
      if (typingSent) {
        typingSent = false;
        ontyping(false);
      }
    }, 2000);
  }

  function clearAfterSend(): void {
    endTyping();
    text = '';
    onchange('');
    emojiOpen = false;
    mediaOpen = false;
    if (textarea) textarea.style.height = 'auto';
  }

  function submit(): void {
    const value = text;
    if (!value.trim()) return;
    endTyping();
    onsend(value);
    text = '';
    onchange('');
    emojiOpen = false;
    if (textarea) textarea.style.height = 'auto';
  }

  function cancelReply(): void {
    oncancelreply();
    emojiOpen = false;
    mediaOpen = false;
    textarea?.focus();
  }

  function handleEscapeKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    if (emojiOpen || mediaOpen) {
      emojiOpen = false;
      mediaOpen = false;
      return;
    }
    if (reply) {
      event.preventDefault();
      cancelReply();
    }
  }

  function handleKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  function insertEmoji(emoji: string): void {
    const area = textarea;
    const start = area?.selectionStart ?? text.length;
    const end = area?.selectionEnd ?? text.length;
    text = `${text.slice(0, start)}${emoji}${text.slice(end)}`;
    emojiOpen = false;
    onchange(text);
    autosize();
    requestAnimationFrame(() => {
      if (!textarea) return;
      const caret = start + emoji.length;
      textarea.focus();
      textarea.setSelectionRange(caret, caret);
    });
  }

  async function pickKind(kind: SendKind, dropped = false): Promise<void> {
    mediaOpen = false;
    if (mediaBusy) return;
    mediaBusy = true;
    try {
      const sent = dropped
        ? await (onsenddropped?.(kind) ?? Promise.resolve(false))
        : await onsendmedia(kind);
      if (sent) clearAfterSend();
    } finally {
      mediaBusy = false;
    }
  }

  onDestroy(() => {
    resetTimers();
    if (typingSent) ontyping(false);
  });
</script>

<footer class="z-20 mx-gutter-lg mb-gutter-sm">
  {#if droppedFiles.length > 0}
    <DroppedBar
      files={droppedFiles}
      busy={mediaBusy}
      onpick={(kind) => void pickKind(kind, true)}
      ondismiss={() => ondismissdropped?.()}
    />
  {/if}
  {#if reply}
    <div
      class="glass-float mb-gutter-xs flex items-center justify-between gap-gutter-sm rounded-2xl
        px-gutter-md py-gutter-xs"
    >
      <div class="min-w-0 flex-1">
        <QuotedPreview
          senderName={reply.from_me ? 'Tú' : reply.sender_name}
          preview={messagePreview(reply)}
          message={reply}
        />
      </div>
      <button
        type="button"
        aria-label="Cancelar respuesta"
        title="Cancelar respuesta"
        onclick={cancelReply}
        class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full
          text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface
          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <Icon name="close" class="h-4 w-4" />
      </button>
    </div>
  {/if}
  {#if voice.errorMessage}
    <div
      role="alert"
      class="mb-gutter-xs flex items-center justify-between gap-gutter-sm rounded-2xl border
        border-error/40 bg-error-container/90 py-1 pl-gutter-md pr-gutter-xs
        text-on-error-container shadow-sm"
    >
      <span class="min-w-0 flex-1 font-body text-body-sm text-pretty">{voice.errorMessage}</span>
      {#if voice.canDismissError}
        <button
          type="button"
          aria-label="Descartar aviso"
          title="Descartar aviso"
          onclick={() => voice.dismissError()}
          class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full
            text-on-error-container transition-colors duration-state-change hover:bg-error/15"
        >
          <Icon name="close" class="h-4 w-4" />
        </button>
      {/if}
    </div>
  {/if}
  {#if voice.active}
    <VoiceRecorder {voice} />
  {:else}
    <form
      onsubmit={(event) => { event.preventDefault(); submit(); }}
      onkeydown={handleEscapeKey}
      class="glass-float relative flex items-center gap-gutter-sm rounded-full
        px-gutter-md py-gutter-sm"
    >
    {#if emojiOpen}
      <EmojiPicker onpick={insertEmoji} onclose={() => (emojiOpen = false)} />
    {/if}
    {#if mediaOpen}
      <ComposerMenu
        busy={mediaBusy}
        onpick={(kind) => void pickKind(kind)}
        onclose={() => (mediaOpen = false)}
      />
    {/if}
    <button
      type="button"
      aria-label="Adjuntar archivo"
      title="Adjuntar archivo"
      aria-haspopup="menu"
      aria-expanded={mediaOpen}
      onclick={() => { mediaOpen = !mediaOpen; emojiOpen = false; }}
      class={ATTACH_BUTTON}
    >
      <Icon name="add" class="h-5 w-5" />
    </button>
    <button type="button" aria-label="Elegir emoji" title="Elegir emoji"
      aria-expanded={emojiOpen} onclick={() => { emojiOpen = !emojiOpen; mediaOpen = false; }}
      class={EMOJI_BUTTON}>
      <Icon name="sentiment_satisfied" class="h-5 w-5" />
    </button>
    <textarea
      bind:this={textarea}
      bind:value={text}
      oninput={handleInput}
      onkeydown={handleKey}
      rows="1"
      aria-label="Escribe un mensaje"
      placeholder="Escribe un mensaje..."
      class="max-h-28 min-h-6 flex-1 resize-none border-none bg-transparent px-gutter-xs py-1
        font-body text-body-md text-on-surface placeholder:text-on-surface-variant
        focus-visible:outline-none"
    ></textarea>
    <button type="button" disabled title="Próximamente" aria-label="Enviar foto o vídeo"
      class={DISABLED}>
      <Icon name="photo_camera" class="h-5 w-5" />
    </button>
    <button type="button" aria-label="Grabar nota de voz" title="Grabar nota de voz"
      onclick={() => void voice.start()} class={EMOJI_BUTTON}>
      <Icon name="mic" class="h-5 w-5" />
    </button>
    <button type="submit" aria-label="Enviar mensaje" title="Enviar mensaje"
      aria-disabled={!hasText}
      class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary
        text-on-primary shadow-md ring-1 ring-glass-specular/60 transition-transform
        duration-state-change active:scale-95 aria-disabled:cursor-default
        aria-disabled:active:scale-100">
      <Icon name="arrow_upward" class="h-5 w-5" />
    </button>
  </form>
  {/if}
</footer>
