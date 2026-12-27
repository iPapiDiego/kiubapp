<script lang="ts">
  import { indicatorDialog } from '../../../scripts/presentation-layer';
  import { onMount, tick } from 'svelte';
  import type { Message } from '../../../types/wa';
  import {
    MAX_POLL_OPTIONS, MAX_POLL_OPTION, MAX_POLL_QUESTION, pollReasonText, validatePoll,
  } from '../../../scripts/poll-rules';
  import { richErrorMessage, sendPoll } from '../../../scripts/rich-send';
  import {
    blocksFormEnter, createAttemptGuard, isConfirmedMessageStatus, retryClientIds, watchAccountLock,
  } from '../../../scripts/rich-window';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    chatJid: string;
    replyTo?: string | null;
    onclose: () => void;
    onsent?: (message: Message) => void;
    onerror?: (message: string) => void;
  }
  let { chatJid, replyTo, onclose, onsent, onerror }: Props = $props();

  const BUTTON = 'inline-flex min-h-9 items-center rounded-full px-gutter-lg py-gutter-xs font-label '
    + 'text-label-lg transition-colors duration-state-change focus-visible:outline-2 '
    + 'focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50';

  const guard = createAttemptGuard();
  const ids = retryClientIds();
  let dialogEl = $state<HTMLDialogElement | null>(null);
  let questionEl = $state<HTMLInputElement | null>(null);
  let question = $state('');
  let options = $state<string[]>(['', '']);
  let multiple = $state(false);
  let sending = $state(false);
  let error = $state('');
  let submitted = $state(false);
  let openedJid = chatJid;
  let closed = false;
  let previousFocus: HTMLElement | null = null;

  const validation = $derived(validatePoll(question, options, multiple));
  const validationText = $derived(validation.ok ? '' : pollReasonText(validation.reason));
  const showValidation = $derived(!validation.ok && (submitted || question.trim() !== ''));
  const canAdd = $derived(options.length < MAX_POLL_OPTIONS && !sending);

  function close(): void {
    if (closed) return;
    closed = true;
    if (!sending) guard.cancel();
    if (dialogEl?.open) dialogEl.close();
    onclose();
  }

  function abort(): void {
    guard.cancel();
    close();
  }

  function addOption(): void {
    if (!canAdd) return;
    options = [...options, ''];
  }

  function removeOption(index: number): void {
    if (options.length <= 2 || sending) return;
    options = options.filter((_, position) => position !== index);
  }

  function setOption(index: number, value: string): void {
    options = options.map((option, position) => (position === index ? value : option));
  }

  function onFormKeydown(event: KeyboardEvent): void {
    if (blocksFormEnter(event)) {
      // Rellenar campos con Intro nunca envía el formulario.
      event.preventDefault();
      event.stopPropagation();
    }
  }

  async function submit(): Promise<void> {
    submitted = true;
    if (sending) return;
    const check = validatePoll(question, options, multiple);
    if (!check.ok) return;
    const token = guard.start();
    const jid = chatJid;
    const reply = replyTo ?? null;
    const key = JSON.stringify(['poll', jid, reply, check.question, check.options, check.multiple]);
    const clientId = ids.clientFor(key);
    sending = true;
    error = '';
    try {
      const sent = await sendPoll(jid, clientId, {
        question: check.question,
        options: check.options,
        multiple: check.multiple,
        reply_to: reply,
      });
      if (!guard.active(token)) return;
      if (!sent) {
        sending = false;
        return;
      }
      if (sent.status === 'failed') {
        ids.markFailed(key, clientId, sent);
        sending = false;
        const message = richErrorMessage(new Error('failed'));
        error = message;
        onerror?.(message);
        return;
      }
      if (!isConfirmedMessageStatus(sent.status)) {
        ids.forget(key);
        sending = false;
        const message = richErrorMessage(new Error('unconfirmed'));
        error = message;
        onerror?.(message);
        return;
      }
      ids.markSent(key, clientId);
      sending = false;
      onsent?.(sent);
      close();
    } catch (caught) {
      if (!guard.active(token)) return;
      ids.markFailed(key, clientId);
      sending = false;
      const message = richErrorMessage(caught);
      error = message;
      onerror?.(message);
    }
  }

  onMount(() => {
    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogEl?.showModal();
    void tick().then(() => questionEl?.focus());
    const stopWatch = watchAccountLock(abort);
    return () => {
      if (!sending) guard.cancel();
      stopWatch();
      if (dialogEl?.open) dialogEl.close();
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    };
  });

  // Cambiar de chat con la ventana abierta la cierra sin enviar.
  $effect(() => {
    if (chatJid !== openedJid) {
      openedJid = chatJid;
      close();
    }
  });
</script>

<dialog
  {@attach indicatorDialog}
  bind:this={dialogEl}
  aria-labelledby="poll-composer-title"
  aria-modal="true"
  oncancel={(event) => { event.preventDefault(); close(); }}
  onclick={(event) => { if (event.target === dialogEl) close(); }}
  class="glass-menu m-auto w-full max-w-lg flex-col gap-gutter-md rounded-2xl p-gutter-lg text-on-surface shadow-2xl backdrop:bg-scrim/60"
>
  <form class="flex min-h-0 flex-col gap-gutter-md" onsubmit={(event) => { event.preventDefault(); void submit(); }} onkeydown={onFormKeydown}>
    <header class="flex items-center justify-between gap-gutter-md">
      <h2 id="poll-composer-title" class="font-label text-headline-sm text-on-surface">Encuesta</h2>
      <button
        type="button"
        aria-label={sending ? 'Cerrar' : 'Cerrar encuesta'}
        onclick={close}
        class="glass-button inline-flex h-9 w-9 items-center justify-center rounded-full text-on-surface focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icon name="close" class="h-5 w-5" />
      </button>
    </header>

    <label class="flex flex-col gap-gutter-xs">
      <span class="font-label text-label-sm text-on-surface-variant">Pregunta</span>
      <input
        bind:this={questionEl}
        bind:value={question}
        type="text"
        maxlength={MAX_POLL_QUESTION}
        autocomplete="off"
        placeholder="Pregunta"
        disabled={sending}
        aria-invalid={showValidation && !validation.ok}
        class="glass-field min-h-10 rounded-lg px-gutter-md font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-primary"
      />
    </label>

    <fieldset class="flex min-h-0 flex-col gap-gutter-xs">
      <legend class="font-label text-label-sm text-on-surface-variant">Opciones</legend>
      <div class="flex max-h-64 flex-col gap-gutter-xs overflow-y-auto pr-0.5">
        {#each options as option, index (index)}
          <div class="flex items-center gap-gutter-xs">
            <label class="min-w-0 flex-1">
              <span class="sr-only">Opción {index + 1}</span>
              <input
                value={option}
                oninput={(event) => setOption(index, event.currentTarget.value)}
                type="text"
                maxlength={MAX_POLL_OPTION}
                autocomplete="off"
                placeholder={`Opción ${index + 1}`}
                disabled={sending}
                class="glass-field min-h-10 w-full rounded-lg px-gutter-md font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-2 focus-visible:outline-primary"
              />
            </label>
            {#if options.length > 2}
              <button
                type="button"
                aria-label={`Quitar opción ${index + 1}`}
                disabled={sending}
                onclick={() => removeOption(index)}
                class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
              >
                <Icon name="delete" class="h-4 w-4" />
              </button>
            {/if}
          </div>
        {/each}
      </div>
      {#if options.length < MAX_POLL_OPTIONS}
        <button
          type="button"
          disabled={!canAdd}
          onclick={addOption}
          class="inline-flex min-h-9 w-fit items-center gap-1 rounded-full px-gutter-sm font-label text-label-md text-primary hover:bg-surface-container-high/70 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
        >
          <Icon name="add" class="h-4 w-4" />
          Añadir opción
        </button>
      {/if}
    </fieldset>

    <label class="flex items-center gap-gutter-sm font-body text-body-md text-on-surface">
      <input bind:checked={multiple} type="checkbox" disabled={sending} class="h-4 w-4 accent-primary" />
      Permitir varias respuestas
    </label>

    {#if sending}
      <p role="status" aria-live="polite" class="font-body text-body-sm text-on-surface-variant">Se está enviando; puedes cerrar esta ventana</p>
    {/if}
    {#if error}
      <p role="alert" class="font-body text-body-sm text-error">{error}</p>
    {:else if showValidation}
      <p role="alert" class="font-body text-body-sm text-error">{validationText}</p>
    {/if}

    <div class="flex justify-end gap-gutter-sm">
      <button type="button" onclick={close} class="{BUTTON} text-on-surface hover:bg-surface-container-high">
        {sending ? 'Cerrar' : 'Cancelar'}
      </button>
      <button
        type="submit"
        disabled={sending}
        class="{BUTTON} bg-primary text-on-primary shadow-sm hover:opacity-95"
      >
        {sending ? 'Enviando…' : 'Enviar encuesta'}
      </button>
    </div>
  </form>
</dialog>
