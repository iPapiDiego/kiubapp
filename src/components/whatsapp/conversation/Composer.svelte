<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import type { Attachment, Message } from '../../../types/wa';
  import { closeOneLayer } from '../../../scripts/conversation-escape';
  import { watchComposerFocus } from '../../../scripts/conversation-focus';
  import { editableText } from '../../../scripts/action-rules';
  import { messagePreview } from '../../../scripts/conversation-logic';
  import { type SendKind } from '../../../scripts/conversation-media';
  import type { VoiceRecorderController } from '../../../scripts/voice-recorder.svelte';
  import ComposerMenu from './ComposerMenu.svelte';
  import MentionList from './MentionList.svelte';
  import EditingBar from './EditingBar.svelte';
  import AttachmentTray from './AttachmentTray.svelte';
  import EmojiPicker from './EmojiPicker.svelte';
  import QuotedPreview from './QuotedPreview.svelte';
  import VoiceRecorder from './VoiceRecorder.svelte';
  import { createMentionComposer } from '../../../scripts/mentions-composer.svelte';
  import { createTypingNotifier } from '../../../scripts/composer-typing';
  import { handleComposerPaste } from '../../../scripts/composer-paste-runtime';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    initialDraft?: string;
    reply?: Message | null;
    /** Mensaje propio en edición: el borrador anterior se guarda aparte. */
    editing?: Message | null;
    onsaveedit?: (text: string) => Promise<boolean>;
    oncanceledit?: () => void;
    droppedFiles?: Attachment[];
    getDraft?: () => string;
    voice: VoiceRecorderController;
    onchange: (value: string) => void;
    onsend: (text: string) => void;
    onsendmedia: (kind: SendKind) => Promise<boolean>;
    onsenddropped?: (kind: SendKind) => Promise<boolean>;
    ondismissdropped?: () => void;
    onremoveattachment?: (file: Attachment) => void;
    ontyping: (typing: boolean) => void;
    oncancelreply: () => void;
  }

  let {
    initialDraft = '',
    reply = null,
    editing = null,
    onsaveedit,
    oncanceledit,
    droppedFiles = [],
    getDraft = () => '',
    voice,
    onchange,
    onsend,
    onsendmedia,
    onsenddropped,
    ondismissdropped,
    onremoveattachment,
    ontyping,
    oncancelreply,
  }: Props = $props();

  const SAVE_LABELS = { 'aria-label': 'Guardar cambios', title: 'Guardar cambios' };
  const EMOJI_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors duration-state-change hover:bg-surface-container-lowest/70 hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-50';
  const RIGHT_BUTTON = 'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-60';
  const ATTACH_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

  let text = $state(initialDraft);
  let emojiOpen = $state(false);
  let mediaOpen = $state(false);
  let mediaBusy = $state(false);
  let attachButton = $state<HTMLButtonElement | null>(null);
  let textarea = $state<HTMLTextAreaElement | null>(null);
  let pasteError = $state('');
  let wasVoiceActive = false;
  let lastReplyId: string | null = null;
  const typing = createTypingNotifier((value) => ontyping(value));

  const mention = createMentionComposer({
    getText: () => text, editing: () => !!editing, getArea: () => textarea,
    setText: (value, caret) => {
      text = value; if (!editing) onchange(value);
      void tick().then(() => { autosize(); if (textarea) { textarea.focus(); textarea.setSelectionRange(caret, caret); textarea.scrollTop = textarea.scrollHeight; } });
    },
  });

  $effect(() => mention.observe(text));

  const hasText = $derived(text.trim().length > 0);
  const hasAttachments = $derived(droppedFiles.length > 0);
  const showSend = $derived(hasText || hasAttachments);

  let draftBefore = '';
  let editingId: string | null = null;
  let saving = $state(false);

  // Entrar en edición aparta el borrador; salir (guardar o Esc) lo devuelve.
  $effect(() => {
    const id = editing?.id ?? null;
    if (id === editingId) return;
    untrack(() => {
      if (editingId === null) draftBefore = text;
      editingId = id;
      typing.stop();
      emojiOpen = false;
      mediaOpen = false;
      text = editing ? editableText(editing) : draftBefore;
      void tick().then(() => {
        autosize();
        textarea?.focus();
        textarea?.setSelectionRange(text.length, text.length);
      });
    });
  });

  // Última respuesta y bandeja visibles: se pintan mientras dura su salida.
  let lastReply: Message | null = null;
  let lastFiles: Attachment[] = [];
  const shownReply = $derived.by(() => (lastReply = reply ?? lastReply));
  const shownFiles = $derived.by(() => (lastFiles = droppedFiles.length ? droppedFiles : lastFiles));
  const motion = (ms: number): number =>
    window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : ms;
  const slide = (_node: Element) => ({
    duration: motion(180),
    css: (t: number) => `opacity: ${t}; transform: translateY(${(1 - t) * 10}px)`,
  });

  // Al enviar, la cita y la bandeja se van en el mismo cuadro en que entra el mensaje: si
  // duraran su salida, la lista daría un segundo salto al soltar ellas su alto.
  let sentNow = false;
  const appear = (node: Element) => { sentNow = false; return slide(node); };
  const vanish = (node: Element) => (sentNow ? { duration: 0 } : slide(node));
  const pop = (_node: Element) => ({
    duration: motion(120),
    css: (t: number) => `opacity: ${t}; transform: scale(${0.6 + 0.4 * t})`,
  });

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

  onMount(() => watchComposerFocus(() => textarea, () => voice.active));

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

  function autosize(): void {
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(120, textarea.scrollHeight)}px`;
  }

  function handleInput(): void {
    autosize();
    mention.input(textarea);
    // Lo que se edita no es un borrador ni se anuncia como «escribiendo».
    if (editing) return;
    onchange(text);
    typing.update(text);
  }

  async function saveEdit(): Promise<void> {
    if (saving || !text.trim()) return;
    saving = true;
    await onsaveedit?.(text);
    saving = false;
  }

  function submit(): void {
    if (editing) {
      void saveEdit();
      return;
    }
    if (hasAttachments) {
      sentNow = true;
      void sendTray();
      return;
    }
    const outgoing = mention.outgoing();
    if (!outgoing.text.trim()) return;
    typing.stop();
    sentNow = true;
    onsend(outgoing.text);
    text = '';
    onchange('');
    emojiOpen = false;
    if (textarea) textarea.style.height = 'auto';
  }

  async function sendTray(): Promise<void> {
    if (!onsenddropped) return;
    typing.stop();
    emojiOpen = false;
    mediaOpen = false;
    // No bloquea nada mientras sube: la bandeja se vacía en el acto y el orden lo lleva la cola.
    // El envío toma el texto del borrador antes de su primera espera.
    const sending = onsenddropped('document');
    text = getDraft();
    void tick().then(autosize);
    await sending;
  }

  function cancelReply(): void {
    oncancelreply();
    emojiOpen = false;
    mediaOpen = false;
    textarea?.focus();
  }

  function closeMediaMenu(restoreFocus = false): void {
    mediaOpen = false;
    if (!restoreFocus) return;
    void tick().then(() => {
      if (!mediaOpen) attachButton?.focus({ preventScroll: true });
    });
  }

  function handleEscapeKey(event: KeyboardEvent): void {
    closeOneLayer(event, [
      [emojiOpen || mediaOpen, () => { emojiOpen = false; mediaOpen = false; }],
      [!!editing, () => { oncanceledit?.(); textarea?.focus(); }],
      [!!reply, cancelReply],
      [hasAttachments, () => { ondismissdropped?.(); textarea?.focus(); }],
    ]);
  }

  function handleKey(event: KeyboardEvent): void {
    if (mention.handleKey(event)) return;
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
      event.preventDefault();
      submit();
    }
  }

  function handlePaste(event: ClipboardEvent): void {
    handleComposerPaste(event, {
      editing: !!editing,
      voiceActive: voice.active,
      setError: (message) => { pasteError = message; },
      insertText: insertTextAtCaret,
    });
  }

  function insertTextAtCaret(value: string): void {
    const area = textarea;
    const start = area?.selectionStart ?? text.length;
    const end = area?.selectionEnd ?? text.length;
    text = `${text.slice(0, start)}${value}${text.slice(end)}`;
    emojiOpen = false;
    if (!editing) onchange(text);
    autosize();
    void tick().then(() => {
      mention.input(textarea);
      if (!editing) typing.update(text);
      if (!textarea) return;
      textarea.focus();
      textarea.setSelectionRange(start + value.length, start + value.length);
    });
  }

  /** Abre el selector y llena la bandeja; no envía nada. */
  async function pickKind(kind: SendKind): Promise<void> {
    mediaOpen = false;
    if (mediaBusy) return;
    mediaBusy = true;
    try {
      await onsendmedia(kind);
    } finally {
      mediaBusy = false;
      textarea?.focus();
    }
  }

  function removeAttachment(file: Attachment): void {
    onremoveattachment?.(file);
    if (droppedFiles.length === 0) textarea?.focus();
  }

  // Al descartar un adjunto fallido su texto vuelve al cuadro, si está vacío.
  $effect(() => {
    const restore = (): void => {
      if (text || editing) return;
      text = getDraft();
      void tick().then(autosize);
    };
    window.addEventListener('wa-draft-restored', restore);
    return () => window.removeEventListener('wa-draft-restored', restore);
  });

  onDestroy(() => {
    typing.stop();
    mention.destroy();
  });
</script>

{#snippet quoteCard(reply: Message)}
  <div class="min-w-0 flex-1">
    <QuotedPreview
      senderName={reply.from_me ? 'Tú' : reply.sender_name}
      preview={messagePreview(reply)}
      message={reply}
    />
  </div>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<footer class="z-20 mx-gutter-lg mb-gutter-sm" data-composer-root onkeydown={handleEscapeKey}>
  {#if editing}
    <EditingBar preview={editableText(editing)} oncancel={() => { oncanceledit?.(); textarea?.focus(); }} />
  {/if}
  {#if droppedFiles.length > 0 && !editing}
    <div in:appear out:vanish>
      <AttachmentTray
        files={shownFiles}
        busy={mediaBusy}
        onadd={() => { mediaOpen = true; emojiOpen = false; }}
        onremove={removeAttachment}
      />
    </div>
  {/if}
  {#if reply && shownReply}
    <div
      in:appear out:vanish
      class="glass-float mb-gutter-xs flex items-center justify-between gap-gutter-sm rounded-2xl
        px-gutter-md py-gutter-xs"
    >
      {@render quoteCard(shownReply)}
      <button
        type="button"
        aria-label="Cancelar respuesta"
        title="Cancelar respuesta"
        onclick={cancelReply}
        class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full
          text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface
          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        <Icon name="close" class="h-4 w-4" />
      </button>
    </div>
  {/if}
  {#if pasteError}
    <div role="alert" class="mb-gutter-xs flex items-center justify-between gap-gutter-sm rounded-2xl border border-error/40 bg-error-container/90 py-1 pl-gutter-md pr-gutter-xs text-on-error-container shadow-sm"><span class="min-w-0 flex-1 font-body text-body-sm text-pretty">{pasteError}</span><button type="button" aria-label="Descartar aviso" onclick={() => (pasteError = '')} class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-error-container hover:bg-error/15"><Icon name="close" class="h-4 w-4" /></button></div>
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
      class="composer-form glass-float relative flex items-center gap-gutter-sm rounded-full
        px-gutter-md py-gutter-sm max-[860px]:gap-gutter-xs max-[860px]:px-gutter-sm"
    >
    {#if mention.open}
      <MentionList id={mention.listboxId} items={mention.items} activeIndex={mention.activeIndex}
        onchoose={(index) => mention.choose(index)} />
    {/if}
    {#if emojiOpen}
      <EmojiPicker onpick={insertTextAtCaret} onclose={() => (emojiOpen = false)} />
    {/if}
    {#if mediaOpen}
      <ComposerMenu
        busy={mediaBusy}
        onpick={(kind) => void pickKind(kind)}
        onclose={closeMediaMenu}
      />
    {/if}
    <button
      bind:this={attachButton}
      type="button"
      aria-label="Adjuntar archivo"
      title="Adjuntar archivo"
      aria-haspopup="menu"
      aria-expanded={mediaOpen}
      disabled={!!editing}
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
      {...mention.attrs}
      oninput={handleInput}
      onkeydown={handleKey}
      onpaste={handlePaste}
      oncompositionstart={() => mention.compositionStart()}
      oncompositionend={(event) => mention.compositionEnd(event.currentTarget)}
      onblur={() => mention.close()}
      rows="1"
      aria-label="Escribe un mensaje"
      placeholder={hasAttachments ? 'Añade un comentario…' : 'Escribe un mensaje…'}
      class="composer-input max-h-28 min-h-6 flex-1 resize-none border-none bg-transparent
        px-gutter-xs py-1 font-body text-on-surface placeholder:text-on-surface-variant
        focus:outline-none focus-visible:outline-none"
    ></textarea>
    <button type="button" aria-label="Añadir foto" title="Añadir foto" disabled={mediaBusy || !!editing}
      onclick={() => void pickKind('image')} class={EMOJI_BUTTON}>
      <Icon name="image" class="h-5 w-5" />
    </button>
    <span class="grid h-10 w-10 shrink-0 place-items-center">
    {#if showSend}
      <button type="submit" aria-label="Enviar mensaje" title="Enviar mensaje" {...editing ? SAVE_LABELS : {}}
        disabled={mediaBusy || saving}
        transition:pop
        class="{RIGHT_BUTTON} [grid-area:1/1] bg-primary text-on-primary shadow-md ring-1 ring-glass-specular/60
          active:scale-95 disabled:active:scale-100">
        <Icon name={editing ? 'check' : 'arrow_upward'} class="h-5 w-5" />
      </button>
    {:else if !editing}
      <button type="button" aria-label="Grabar nota de voz" title="Grabar nota de voz"
        transition:pop
        onclick={() => void voice.start()}
        class="{RIGHT_BUTTON} [grid-area:1/1] text-on-surface-variant hover:bg-surface-container-lowest/70 hover:text-on-surface">
        <Icon name="mic" class="h-5 w-5" />
      </button>
    {/if}
    </span>
  </form>
  {/if}
</footer>

<style>
  .composer-form:focus-within {
    box-shadow:
      0 0 0 2px var(--color-primary),
      var(--glass-shadow-float),
      var(--glass-ring),
      var(--glass-highlight) !important;
  }

  .composer-form textarea:focus,
  .composer-form textarea:focus-visible {
    outline: none !important;
  }

  .composer-input {
    font-size: calc(14px * var(--app-text-scale, 1));
    line-height: calc(20px * var(--app-text-scale, 1));
  }

  @media (prefers-reduced-motion: reduce) {
    .composer-form :global(button) {
      transition: none;
    }
  }
</style>
