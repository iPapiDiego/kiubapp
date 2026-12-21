<script lang="ts">
  import { onDestroy, tick } from 'svelte';
  import type { Message } from '../../../types/wa';
  import { messagePreview } from '../../../scripts/conversation-logic';
  import { type SendKind } from '../../../scripts/conversation-media';
  import type { VoiceRecorderController } from '../../../scripts/voice-recorder.svelte';
  import ComposerMenu from './ComposerMenu.svelte';
  import DroppedBar from './DroppedBar.svelte';
  import EmojiPicker from './EmojiPicker.svelte';
  import QuotedPreview from './QuotedPreview.svelte';
  import VoiceRecorder from './VoiceRecorder.svelte';

  interface Props {
    initialDraft?: string;
    reply?: Message | null;
    droppedCount?: number;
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
    droppedCount = 0,
    voice,
    onchange,
    onsend,
    onsendmedia,
    onsenddropped,
    ondismissdropped,
    ontyping,
    oncancelreply,
  }: Props = $props();

  const ICON = {
    add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
    smile:
      'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 '
      + '11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm3.5-9c.83 '
      + '0 1.5-.67 1.5-1.5S16.33 8 15.5 8 14 8.67 14 9.5s.67 1.5 1.5 1.5zm-7 0c.83 0 '
      + '1.5-.67 1.5-1.5S9.33 8 8.5 8 7 8.67 7 9.5 7.67 11 8.5 11zm3.5 6.5c2.33 0 '
      + '4.31-1.46 5.11-3.5H6.89c.8 2.04 2.78 3.5 5.11 3.5z',
    camera:
      'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM9 2 7.17 4H4c-1.1 0-2 .9-2 '
      + '2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2h-3.17L15 2H9zm3 '
      + '15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5z',
    mic:
      'M12 14c1.66 0 3-1.34 3-3V5c0-1.66-1.34-3-3-3S9 3.34 9 5v6c0 1.66 1.34 3 3 '
      + '3zm5.91-3c-.49 0-.9.36-.98.85C16.52 14.2 14.47 16 12 16s-4.52-1.8-4.93-4.15c-.08'
      + '-.49-.49-.85-.98-.85-.61 0-1.09.54-1 1.14.49 3 2.89 5.35 5.91 5.78V20H9c-.55 '
      + '0-1 .45-1 1s.45 1 1 1h6c.55 0 1-.45 1-1s-.45-1-1-1h-2v-2.08c3.02-.43 '
      + '5.42-2.78 5.91-5.78.1-.6-.39-1.14-1-1.14z',
    send: 'M4 12l1.41 1.41L11 7.83V20h2V7.83l5.58 5.59L20 12l-8-8-8 8z',
    close:
      'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 '
      + '17.59 19 19 17.59 13.41 12z',
  };
  const DISABLED = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'text-on-surface-variant disabled:cursor-default';
  const EMOJI_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'text-on-surface-variant transition-colors duration-state-change '
    + 'hover:bg-surface-container-lowest/70 hover:text-on-surface';
  const ATTACH_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'border border-glass-specular/80 bg-surface-container-lowest/75 text-on-surface shadow-sm '
    + 'hover:bg-surface-container-lowest';

  let text = $state(initialDraft);
  let emojiOpen = $state(false);
  let mediaOpen = $state(false);
  let mediaBusy = $state(false);
  let textarea = $state<HTMLTextAreaElement | null>(null);
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  let stopTimer: ReturnType<typeof setTimeout> | undefined;
  let typingSent = false;
  let wasVoiceActive = false;

  const hasText = $derived(text.trim().length > 0);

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

  function handleKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      emojiOpen = false;
      mediaOpen = false;
      return;
    }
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

<footer class="z-20 mx-gutter-lg mb-gutter-lg">
  {#if droppedCount > 0}
    <DroppedBar
      count={droppedCount}
      busy={mediaBusy}
      onpick={(kind) => void pickKind(kind, true)}
      ondismiss={() => ondismissdropped?.()}
    />
  {/if}
  {#if reply}
    <div
      class="mb-gutter-xs flex items-center justify-between gap-gutter-sm rounded-2xl border
        border-glass-specular/85 bg-surface-container-lowest/65 px-gutter-md py-gutter-xs
        shadow-sm backdrop-blur-xl"
    >
      <div class="min-w-0 flex-1">
        <QuotedPreview
          senderName={reply.from_me ? 'Tú' : reply.sender_name}
          preview={messagePreview(reply)}
        />
      </div>
      <button
        type="button"
        aria-label="Cancelar respuesta"
        title="Cancelar respuesta"
        onclick={() => { oncancelreply(); emojiOpen = false; mediaOpen = false; }}
        class="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full
          text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
      >
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.close} />
        </svg>
      </button>
    </div>
  {/if}
  {#if voice.errorMessage}
    <div
      role="alert"
      class="mb-gutter-xs flex items-center justify-between gap-gutter-sm rounded-2xl border
        border-error/40 bg-error-container/90 py-1 pl-gutter-md pr-gutter-xs
        text-on-error-container shadow-sm backdrop-blur-xl"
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
          <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.close} />
          </svg>
        </button>
      {/if}
    </div>
  {/if}
  {#if voice.active}
    <VoiceRecorder {voice} />
  {:else}
    <form
      onsubmit={(event) => { event.preventDefault(); submit(); }}
      class="relative flex items-end gap-gutter-sm rounded-full border border-glass-specular
        bg-surface-container-lowest/65 px-gutter-md py-gutter-sm shadow-lg
        ring-1 ring-glass-specular/60 backdrop-blur-2xl"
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
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.add} /></svg>
    </button>
    <button type="button" aria-label="Elegir emoji" title="Elegir emoji"
      aria-expanded={emojiOpen} onclick={() => { emojiOpen = !emojiOpen; mediaOpen = false; }}
      class={EMOJI_BUTTON}>
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.smile} /></svg>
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
        font-body text-body-md text-on-surface placeholder:text-on-surface-variant"
    ></textarea>
    <button type="button" disabled title="Próximamente" aria-label="Enviar foto o vídeo"
      class={DISABLED}>
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.camera} /></svg>
    </button>
    {#if hasText}
      <button type="submit" aria-label="Enviar mensaje" title="Enviar mensaje"
        class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary
          text-on-primary shadow-md ring-1 ring-glass-specular/60 transition-transform
          duration-state-change active:scale-95">
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.send} /></svg>
      </button>
    {:else}
      <button type="button" aria-label="Grabar nota de voz" title="Grabar nota de voz"
        onclick={() => void voice.start()}
        class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary
          text-on-primary shadow-md ring-1 ring-glass-specular/60 transition-transform
          duration-state-change active:scale-95">
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.mic} /></svg>
      </button>
    {/if}
  </form>
  {/if}
</footer>
