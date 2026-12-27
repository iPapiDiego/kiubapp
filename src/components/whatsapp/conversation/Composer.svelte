<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte';
  import type { Attachment, Message } from '../../../types/wa';
  import type { ComposerProps } from '../../../scripts/composer-types';
  import { closeOneLayer } from '../../../scripts/conversation-escape';
  import { watchComposerFocus } from '../../../scripts/conversation-focus';
  import { editableText } from '../../../scripts/action-rules';
  import { messagePreview } from '../../../scripts/conversation-logic';
  import ComposerMenu from './ComposerMenu.svelte';
  import MentionList from './MentionList.svelte';
  import QuickReplyList from './QuickReplyList.svelte';
  import EditingBar from './EditingBar.svelte';
  import EmojiPicker from './EmojiPicker.svelte';
  import QuotedPreview from './QuotedPreview.svelte';
  import VoiceRecorder from './VoiceRecorder.svelte';
  import { createMentionComposer } from '../../../scripts/mentions-composer.svelte';
  import { createQuickReplyComposer } from '../../../scripts/quick-replies-composer.svelte';
  import { createTypingNotifier } from '../../../scripts/composer-typing';
  import { handleComposerPaste } from '../../../scripts/composer-paste-runtime';
  import { createComposerEditing, watchDraftRestore } from '../../../scripts/composer-editing.svelte';
  import { createComposerPresence } from '../../../scripts/composer-presence.svelte';
  import { createComposerInput, autosizeTextarea } from '../../../scripts/composer-input';
  import { createComposerMenus, shouldClearReply } from '../../../scripts/composer-menus.svelte';
  import { watchVoiceFocus } from '../../../scripts/composer-focus.svelte';
  import { createComposerSend } from '../../../scripts/composer-send';
  import Icon from '../../ui/Icon.svelte';
  import LinkPreviewComposer from './LinkPreviewComposer.svelte';
  import ComposerAlerts from './ComposerAlerts.svelte';
  import AttachmentTray from './AttachmentTray.svelte';
  import ComposerLayers from './ComposerLayers.svelte';

  let {
    chatJid = '',
    chatKind,
    getRoot,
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
    onundo,
    quickReplies,
  }: ComposerProps = $props();

  const SAVE_LABELS = { 'aria-label': 'Guardar cambios', title: 'Guardar cambios' };
  const EMOJI_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors duration-state-change hover:bg-surface-container-lowest/70 hover:text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-50 max-[860px]:h-8 max-[860px]:w-8 @max-[480px]:h-8 @max-[480px]:w-8';
  const RIGHT_BUTTON = 'inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:cursor-default disabled:opacity-60 max-[860px]:h-9 max-[860px]:w-9 @max-[480px]:h-9 @max-[480px]:w-9';
  const ATTACH_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary max-[860px]:h-8 max-[860px]:w-8 @max-[480px]:h-8 @max-[480px]:w-8';

  let text = $state(initialDraft);
  let attachButton = $state<HTMLButtonElement | null>(null);
  let stickerButton = $state<HTMLButtonElement | null>(null);
  let textarea = $state<HTMLTextAreaElement | null>(null);
  let pasteError = $state('');
  let lastReplyId: string | null = null;
  const typing = createTypingNotifier((value) => ontyping(value));

  function replaceText(value: string, caret: number, syncMentions = false): void {
    text = value; if (!editing) onchange(value);
    void tick().then(() => {
      autosize();
      if (!textarea) return;
      textarea.focus(); textarea.setSelectionRange(caret, caret);
      textarea.scrollTop = textarea.scrollHeight;
      if (syncMentions) mention.input(textarea);
    });
  }

  let focusComposerAfterSend = false;

  function closeAllLayers(): void {
    menus.closeAll();
    mention.close();
    quick.close();
  }

  const menus = createComposerMenus({
    getArea: () => textarea,
    onpick: (kind) => onsendmedia(kind),
    getChatJid: () => chatJid ?? '',
    getReplyId: () => reply?.id ?? null,
    canOpen: () => !editing && !voice.active,
    onOpen: () => { mention.close(); quick.close(); },
    onReset: () => closeAllLayers(),
    onRichOpen: () => { focusComposerAfterSend = false; },
  });

  const mention = createMentionComposer({
    getText: () => text, editing: () => !!editing, getArea: () => textarea,
    chatJid: chatJid || undefined, chatKind,
    setText: (value, caret) => replaceText(value, caret),
  });

  const quick = createQuickReplyComposer({
    getText: () => text, editing: () => !!editing, getArea: () => textarea,
    repository: quickReplies, onOpen: () => { mention.close(); menus.closeAll(); },
    chatJid: chatJid || undefined,
    setText: (value, caret) => replaceText(value, caret, true),
  });

  $effect(() => { mention.observe(text); quick.observe(text); });

  const hasText = $derived(text.trim().length > 0);
  const hasAttachments = $derived(droppedFiles.length > 0);
  const showSend = $derived(hasText || hasAttachments);
  const listAttrs = $derived(quick.open ? quick.attrs : mention.attrs);
  const autosize = (): void => autosizeTextarea(textarea);

  const editingState = createComposerEditing({
    editing: () => editing, getText: () => text,
    setText: (value) => { text = value; if (!editing) mention.reload?.(value); },
    getDraft: () => getDraft(),
    getArea: () => textarea, autosize, stopTyping: () => typing.stop(),
    closeMenus: () => closeAllLayers(), save: (value) => onsaveedit?.(value),
  });

  // Una sola capa a la vez: si se abre una lista, cierran las demás.
  let mentionWasOpen = false;
  $effect(() => {
    const open = mention.open;
    if (open && !mentionWasOpen) untrack(() => menus.closeAll());
    mentionWasOpen = open;
  });

  // Bloqueo o cambio de cuenta: las escuchas solo existen mientras hay una capa abierta.
  $effect(() => {
    const active = menus.emojiOpen || menus.mediaOpen || menus.richOpen !== null
      || mention.open || quick.open;
    menus.setWatching(active);
  });

  let lastChatJid = '';
  let chatJidSeen = false;
  $effect(() => {
    const jid = chatJid ?? '';
    if (!chatJidSeen) {
      chatJidSeen = true;
      lastChatJid = jid;
      return;
    }
    if (jid === lastChatJid) return;
    lastChatJid = jid;
    untrack(closeAllLayers);
  });

  $effect(() => {
    if (voice.active) untrack(closeAllLayers);
  });

  const presence = createComposerPresence({
    reply: () => reply, droppedFiles: () => droppedFiles,
  });
  const { appear, vanish, pop } = presence;

  const send = createComposerSend({
    editing: () => !!editing,
    hasAttachments: () => hasAttachments,
    getText: () => text,
    setText: (value) => { text = value; },
    getArea: () => textarea,
    getDraft: () => getDraft(),
    outgoing: () => mention.outgoing(),
    saveEdit: () => editingState.saveEdit(),
    stopTyping: () => typing.stop(),
    autosize,
    closeEmoji: () => menus.closeEmoji(),
    closeMedia: () => menus.closeMedia(),
    markSent: () => presence.markSent(),
    get onchange() { return onchange; },
    get onsend() { return onsend; },
    get onsenddropped() { return onsenddropped; },
  });

  const { handleInput, handleKey, insertTextAtCaret } = createComposerInput({
    getText: () => text,
    setText: (value) => { text = value; },
    getArea: () => textarea,
    editing: () => !!editing,
    onchange: (value) => onchange(value),
    mention, quick,
    typing,
    closeEmoji: () => menus.closeEmoji(),
    autosize,
    submit: () => send.submit(),
    undo: (event) => onundo?.(event) ?? false,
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

  onMount(() => watchComposerFocus(() => textarea, () => voice.active, {
    root: getRoot,
    chatJid: chatJid || undefined,
  }));

  watchVoiceFocus({
    getArea: () => textarea, voiceActive: () => voice.active, closeMenus: () => menus.closeAll(),
  });

  function cancelReply(): void {
    oncancelreply();
    menus.closeAll();
    textarea?.focus();
  }

  function closeMediaMenu(restoreFocus = false): void {
    menus.mediaOpen = false;
    if (!restoreFocus) return;
    void tick().then(() => {
      if (!menus.mediaOpen) attachButton?.focus({ preventScroll: true });
    });
  }

  /** Cierra la ventana nueva activa; al salir con Esc o Cancelar devuelve el foco. */
  function closeRichLayer(restoreFocus = false): void {
    const opener = menus.richOpener;
    const wasOpen = menus.richOpen !== null;
    const toComposer = focusComposerAfterSend;
    focusComposerAfterSend = false;
    menus.closeRich();
    if (!restoreFocus || !wasOpen) return;
    void tick().then(() => {
      if (menus.richOpen !== null) return;
      if (toComposer) {
        textarea?.focus({ preventScroll: true });
        return;
      }
      const button = opener === 'sticker' ? stickerButton
        : opener === 'attach' ? attachButton : null;
      if (button && button.isConnected !== false && !button.disabled) {
        button.focus({ preventScroll: true });
      } else {
        textarea?.focus({ preventScroll: true });
      }
    });
  }

  /** La ventana confirma el envío: solo quita la cita si sigue siendo la misma. */
  function handleRichSent(
    _message?: Message,
    openedReplyId: string | null = menus.richReplyId,
    openedToken?: number,
  ): void {
    const current = reply?.id ?? null;
    if (shouldClearReply(current, openedReplyId)) oncancelreply();
    const sameWindow = openedToken === undefined || openedToken === menus.richToken;
    if (sameWindow && menus.richOpen !== null && menus.richOpen !== 'sticker') {
      focusComposerAfterSend = true;
    }
  }

  function handleEscapeKey(event: KeyboardEvent): void {
    closeOneLayer(event, [
      [menus.richOpen !== null, () => closeRichLayer(true)],
      [quick.open, () => quick.close()],
      [menus.emojiOpen || menus.mediaOpen, () => menus.closeAll()],
      [!!editing, () => { oncanceledit?.(); textarea?.focus(); }],
      [!!reply, cancelReply],
      [hasAttachments, () => { ondismissdropped?.(); textarea?.focus(); }],
    ]);
  }

  function handlePaste(event: ClipboardEvent): void {
    handleComposerPaste(event, {
      chatJid: chatJid || undefined,
      editing: !!editing,
      voiceActive: voice.active,
      setError: (message) => { pasteError = message; },
      insertText: insertTextAtCaret,
    });
  }

  function removeAttachment(file: Attachment): void {
    onremoveattachment?.(file);
    if (droppedFiles.length === 0) textarea?.focus();
  }

  // Al descartar un adjunto fallido su texto vuelve al cuadro, si está vacío.
  watchDraftRestore({
    jid: chatJid || undefined,
    getText: () => text,
    isEditing: () => !!editing,
    getDraft: () => getDraft(),
    setText: (value) => { text = value; },
    autosize,
  });

  onDestroy(() => {
    menus.dispose();
    typing.stop();
    mention.destroy();
    quick.destroy();
  });
</script>

{#snippet quoteCard(reply: Message)}
  <div class="min-w-0 flex-1">
    <QuotedPreview
      senderName={reply.from_me ? 'Tú' : reply.sender_name}
      preview={messagePreview(reply)}
      message={reply}
      chatJid={chatJid || undefined}
    />
  </div>
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<footer class="z-20 mx-gutter-lg mb-gutter-sm @max-[480px]:mx-gutter-sm" data-composer-root onkeydown={handleEscapeKey}>
  <LinkPreviewComposer {text} editing={!!editing} chatJid={chatJid || undefined} {chatKind} />
  {#if editing}
    <EditingBar preview={editableText(editing)} oncancel={() => { oncanceledit?.(); textarea?.focus(); }} />
  {/if}
  {#if droppedFiles.length > 0 && !editing}
    <div in:appear out:vanish>
      <AttachmentTray files={presence.shownFiles} busy={menus.mediaBusy}
        onadd={() => menus.openMedia()} onremove={removeAttachment} />
    </div>
  {/if}
  {#if reply && presence.shownReply}
    <div
      in:appear out:vanish
      class="glass-float mb-gutter-xs flex items-center justify-between gap-gutter-sm rounded-2xl
        px-gutter-md py-gutter-xs"
    >
      {@render quoteCard(presence.shownReply)}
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
  <ComposerAlerts {pasteError} {voice} ondismisspaste={() => { pasteError = ''; }} />
  {#if voice.active}
    <VoiceRecorder {voice} />
  {:else}
    <form
      onsubmit={(event) => { event.preventDefault(); send.submit(); }}
      class="composer-form glass-float relative flex items-center gap-gutter-sm rounded-full
        px-gutter-md py-gutter-sm max-[860px]:gap-gutter-xs max-[860px]:px-gutter-sm @max-[480px]:gap-gutter-xs @max-[480px]:px-gutter-sm"
    >
    {#if quick.open}
      <QuickReplyList id={quick.listboxId} items={quick.items} activeIndex={quick.activeIndex}
        onchoose={(index) => quick.choose(index)} />
    {:else if mention.open}
      <MentionList id={mention.listboxId} items={mention.items} activeIndex={mention.activeIndex}
        onchoose={(index) => mention.choose(index)} />
    {/if}
    {#if menus.emojiOpen}
      <EmojiPicker onpick={insertTextAtCaret} onclose={() => menus.closeEmoji()} />
    {/if}
    {#if menus.mediaOpen}
      <ComposerMenu
        busy={menus.mediaBusy}
        onpick={(kind) => void menus.pickMenu(kind)}
        onclose={closeMediaMenu}
      />
    {/if}
    <button
      bind:this={attachButton}
      type="button"
      aria-label="Adjuntar archivo"
      title="Adjuntar archivo"
      aria-haspopup="menu"
      aria-expanded={menus.mediaOpen}
      disabled={!!editing}
      onclick={() => menus.toggleMedia()}
      class={ATTACH_BUTTON}
    >
      <Icon name="add" class="h-5 w-5" />
    </button>
    <button type="button" aria-label="Elegir emoji" title="Elegir emoji"
      aria-expanded={menus.emojiOpen} onclick={() => menus.toggleEmoji()}
      class={EMOJI_BUTTON}>
      <Icon name="sentiment_satisfied" class="h-5 w-5" />
    </button>
    <button type="button" bind:this={stickerButton} aria-label="Stickers" title="Stickers"
      aria-haspopup="dialog" aria-expanded={menus.richOpen === 'sticker'}
      disabled={!!editing || menus.mediaBusy}
      onclick={() => menus.toggleSticker()} class={EMOJI_BUTTON}>
      <Icon name="sticker" class="h-5 w-5" />
    </button>
    <textarea
      bind:this={textarea}
      bind:value={text}
      {...listAttrs}
      oninput={handleInput}
      onkeydown={handleKey}
      onpaste={handlePaste}
      oncompositionstart={() => { mention.compositionStart(); quick.compositionStart(); }}
      oncompositionend={(event) => { mention.compositionEnd(event.currentTarget); quick.compositionEnd(event.currentTarget); }}
      onblur={() => { mention.close(); quick.close(); }}
      rows="1"
      aria-label="Escribe un mensaje"
      placeholder={hasAttachments ? 'Añade un comentario…' : 'Escribe un mensaje…'}
      class="composer-input max-h-28 min-h-6 min-w-0 flex-1 resize-none border-none bg-transparent
        px-gutter-xs py-1 font-body text-on-surface placeholder:whitespace-nowrap placeholder:text-on-surface-variant
        focus:outline-none focus-visible:outline-none"
    ></textarea>
    <button type="button" aria-label="Añadir foto" title="Añadir foto" disabled={menus.mediaBusy || !!editing}
      onclick={() => void menus.pickKind('image')} class={EMOJI_BUTTON}>
      <Icon name="image" class="h-5 w-5" />
    </button>
    <span class="grid h-10 w-10 shrink-0 place-items-center max-[860px]:h-9 max-[860px]:w-9">
    {#if showSend}
      <button type="submit" aria-label="Enviar mensaje" title="Enviar mensaje" {...editing ? SAVE_LABELS : {}}
        disabled={menus.mediaBusy || editingState.saving}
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
  {#if menus.richOpen}
    {#key menus.richToken}
      <ComposerLayers
        open={menus.richOpen}
        token={menus.richToken}
        chatJid={menus.richChatJid}
        replyTo={menus.richReplyId}
        onclose={() => closeRichLayer(true)}
        onsent={handleRichSent}
      />
    {/key}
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
