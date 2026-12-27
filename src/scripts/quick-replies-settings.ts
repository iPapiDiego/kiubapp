/** Ajustes > Chats > Frases rápidas: formulario, lista ordenable y borrado con confirmación. */
import type { QuickReply } from '../types/quick-replies';
import {
  MAX_QUICK_REPLIES,
  MAX_QUICK_REPLY_TEXT,
  QUICK_REPLY_FULL_MESSAGE,
  hasQuickReplyShortcut,
  isValidQuickReplyText,
  isValidQuickShortcut,
  normalizeQuickShortcut,
  quickReplySlash,
} from './quick-replies';
import { createQuickReplyRepository } from './quick-replies-repository';
import {
  QUICK_REPLY_ACTION_BUTTON,
  findQuickReplySettingsElements,
} from './quick-replies-settings-dom';
import {
  clearQuickRepliesCache,
  deleteQuickReply,
  loadQuickReplies,
  quickRepliesSnapshot,
  reorderQuickReplies,
  saveQuickReply,
  subscribeQuickReplies,
  type QuickReplyRepository,
} from './quick-replies-store';

export interface QuickRepliesSettingsOptions {
  repository?: QuickReplyRepository;
  doc?: Document;
  win?: Window;
}

export interface QuickRepliesSettingsController {
  refresh(force?: boolean): Promise<void>;
  dispose(): void;
}

let activeController: QuickRepliesSettingsController | null = null;
/** Refresca la lista visible al abrir Ajustes > Chats. */
export function refreshQuickRepliesSettings(): void {
  void activeController?.refresh();
}

/** Conecta la pantalla de frases rápidas con el backend; devuelve el controlador. */
export function setupQuickRepliesSettings(
  options: QuickRepliesSettingsOptions = {},
): QuickRepliesSettingsController {
  const doc = options.doc ?? (typeof document === 'undefined' ? null : document);
  const win = options.win ?? (typeof window === 'undefined' ? null : window);
  const elements = doc ? findQuickReplySettingsElements(doc) : null;
  if (!doc || !elements) {
    return { async refresh() {}, dispose() {} };
  }
  activeController?.dispose();
  const dom: Document = doc;
  const el = elements;
  const repo = options.repository ?? createQuickReplyRepository();
  let items: QuickReply[] = [...quickRepliesSnapshot()];
  let editingId: string | null = null;
  let busy = false;
  let loadedOnce = false;
  let pendingDelete: QuickReply | null = null;
  let focusAfterRender: { id: string; action: string } | null = null;
  let disposed = false;

  function setMessage(text: string, error = false): void {
    el.status.textContent = text;
    el.status.className = error
      ? 'text-body-sm text-error'
      : 'text-body-sm text-on-surface-variant';
  }

  function updateCount(): void {
    el.count.textContent = `${Array.from(el.text.value).length}/${MAX_QUICK_REPLY_TEXT}`;
  }

  function resetForm(): void {
    editingId = null;
    el.shortcut.value = '';
    el.text.value = '';
    updateCount();
  }

  function closeDialog(): void {
    if (typeof el.dialog.close === 'function' && el.dialog.open) el.dialog.close();
    else if (el.dialog.open === undefined) el.dialog.removeAttribute('open');
  }

  function openDialog(): void {
    if (typeof el.dialog.showModal === 'function') el.dialog.showModal();
    else el.dialog.setAttribute('open', '');
  }

  function actionButton(
    label: string,
    action: string,
    item: QuickReply,
    disabled: boolean,
    onClick: () => void,
  ): HTMLButtonElement {
    const button = dom.createElement('button');
    button.type = 'button';
    button.className = QUICK_REPLY_ACTION_BUTTON;
    button.textContent = label;
    button.disabled = disabled;
    button.setAttribute('data-quick-action', action);
    button.setAttribute('data-quick-id', item.id);
    button.setAttribute('aria-label', `${label} frase rápida`);
    button.addEventListener('click', onClick);
    return button;
  }

  function buildRow(item: QuickReply, index: number): HTMLLIElement {
    const row = dom.createElement('li');
    row.className = editingId === item.id
      ? 'flex flex-col gap-gutter-sm rounded-xl py-gutter-md'
      : 'flex flex-col gap-gutter-sm py-gutter-md';
    row.setAttribute('data-quick-id', item.id);
    const top = dom.createElement('div');
    top.className = 'flex flex-wrap items-start justify-between gap-gutter-md';
    const info = dom.createElement('div');
    info.className = 'flex min-w-0 flex-1 flex-col gap-1';
    const slash = dom.createElement('span');
    slash.className = 'font-body text-body-sm text-primary';
    slash.setAttribute('data-private', '');
    slash.textContent = quickReplySlash(item.shortcut);
    const body = dom.createElement('p');
    body.className = 'whitespace-pre-wrap break-words text-body-md text-on-surface';
    body.setAttribute('data-private', '');
    body.textContent = item.text;
    info.append(slash, body);
    const actions = dom.createElement('div');
    actions.className = 'flex shrink-0 flex-wrap items-center gap-gutter-xs';
    const startEdit = (): void => {
      if (busy) return;
      editingId = item.id;
      el.shortcut.value = item.shortcut;
      el.text.value = item.text;
      updateCount();
      setMessage('');
      render();
      el.shortcut.focus();
      el.shortcut.select?.();
    };
    const askDelete = (): void => {
      if (busy) return;
      pendingDelete = item;
      el.deleteText.textContent =
        `¿Borrar la frase rápida «${quickReplySlash(item.shortcut)}»? Esta acción no se puede deshacer.`;
      openDialog();
      el.deleteCancel.focus();
    };
    actions.append(
      actionButton('Subir', 'up', item, busy || index === 0, () => void move(item, -1)),
      actionButton('Bajar', 'down', item, busy || index === items.length - 1, () => void move(item, 1)),
      actionButton('Editar', 'edit', item, busy, startEdit),
      actionButton('Borrar', 'delete', item, busy, askDelete),
    );
    top.append(info, actions);
    row.append(top);
    return row;
  }

  function render(): void {
    el.submit.disabled = busy;
    el.shortcut.disabled = busy;
    el.text.disabled = busy;
    el.cancelEdit.hidden = editingId === null;
    el.submit.textContent = editingId ? 'Guardar cambios' : 'Añadir frase';
    el.empty.hidden = items.length > 0;
    el.empty.textContent = items.length > 0
      ? ''
      : loadedOnce ? 'No tienes frases rápidas todavía.' : 'Cargando frases rápidas…';
    el.list.replaceChildren(...items.map(buildRow));
    if (!busy && focusAfterRender) {
      const { id, action } = focusAfterRender;
      focusAfterRender = null;
      const selector = `[data-quick-action="${action}"][data-quick-id="${id}"]`;
      const next = typeof el.list.querySelector === 'function'
        ? el.list.querySelector<HTMLButtonElement>(selector)
        : null;
      next?.focus();
    }
  }

  async function refresh(force = true): Promise<void> {
    if (disposed || busy) return;
    if (el.section?.hidden) return;
    busy = true;
    render();
    try {
      await loadQuickReplies(repo, force);
      if (disposed) return;
      loadedOnce = true;
      items = [...quickRepliesSnapshot()];
      if (editingId && !items.some((item) => item.id === editingId)) resetForm();
      setMessage('');
    } catch {
      if (disposed) return;
      loadedOnce = true;
      setMessage('No se pudieron cargar las frases rápidas.', true);
    } finally {
      if (!disposed) {
        busy = false;
        render();
      }
    }
  }

  async function handleSubmit(): Promise<void> {
    if (busy) return;
    const shortcut = normalizeQuickShortcut(el.shortcut.value);
    const text = el.text.value;
    if (!isValidQuickShortcut(shortcut)) {
      setMessage('El atajo debe tener de 1 a 32 letras, números, guion o guion bajo.', true);
      el.shortcut.focus();
      return;
    }
    if (hasQuickReplyShortcut(items, shortcut, editingId)) {
      setMessage('Ya existe una frase con ese atajo.', true);
      el.shortcut.focus();
      return;
    }
    if (!isValidQuickReplyText(text)) {
      const tooLong = Array.from(text).length > MAX_QUICK_REPLY_TEXT;
      setMessage(
        tooLong ? 'El texto no puede superar los 4.000 caracteres.' : 'Escribe el texto de la frase.',
        true,
      );
      el.text.focus();
      return;
    }
    if (!editingId && items.length >= MAX_QUICK_REPLIES) {
      setMessage('Puedes guardar hasta 200 frases. Borra alguna para añadir otra.', true);
      return;
    }
    busy = true;
    render();
    try {
      await saveQuickReply(repo, { id: editingId ?? undefined, shortcut, text });
      if (!disposed) {
        resetForm();
        setMessage('Frase rápida guardada.');
      }
    } catch (error) {
      if (!disposed) {
        const detail = typeof error === 'string'
          ? error
          : error instanceof Error ? error.message : '';
        setMessage(
          detail.includes(QUICK_REPLY_FULL_MESSAGE)
            ? QUICK_REPLY_FULL_MESSAGE
            : 'No se pudo guardar la frase rápida.',
          true,
        );
      }
    } finally {
      if (!disposed) {
        busy = false;
        render();
      }
    }
  }

  async function move(item: QuickReply, delta: number): Promise<void> {
    if (busy) return;
    const index = items.findIndex((entry) => entry.id === item.id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= items.length) return;
    const ids = items.map((entry) => entry.id);
    const moved = ids[index]!;
    ids[index] = ids[target]!;
    ids[target] = moved;
    const action = target === 0 ? 'down' : target === items.length - 1 ? 'up' : delta < 0 ? 'up' : 'down';
    focusAfterRender = { id: item.id, action };
    busy = true;
    render();
    try {
      await reorderQuickReplies(repo, ids);
      if (!disposed) setMessage('');
    } catch {
      focusAfterRender = null;
      if (!disposed) setMessage('No se pudo cambiar el orden de las frases.', true);
    } finally {
      if (!disposed) {
        busy = false;
        render();
      }
    }
  }

  async function confirmDelete(): Promise<void> {
    if (busy || !pendingDelete) return;
    const target = pendingDelete;
    busy = true;
    render();
    try {
      await deleteQuickReply(repo, target.id);
      if (!disposed) {
        if (editingId === target.id) resetForm();
        setMessage('Frase rápida borrada.');
      }
    } catch {
      if (!disposed) setMessage('No se pudo borrar la frase rápida.', true);
    } finally {
      pendingDelete = null;
      closeDialog();
      if (!disposed) {
        busy = false;
        render();
      }
    }
  }

  function resetPrivateState(): void {
    clearQuickRepliesCache();
    items = [];
    loadedOnce = false;
    pendingDelete = null;
    focusAfterRender = null;
    busy = false;
    resetForm();
    closeDialog();
    setMessage('');
    render();
  }

  const unsubscribe = subscribeQuickReplies(() => {
    if (disposed) return;
    items = [...quickRepliesSnapshot()];
    if (editingId && !items.some((item) => item.id === editingId)) resetForm();
    render();
  });

  const onSubmit = (event: Event): void => {
    event.preventDefault();
    void handleSubmit();
  };
  const onCancelEdit = (): void => {
    if (busy) return;
    resetForm();
    setMessage('');
    render();
    el.shortcut.focus();
  };
  const onTextInput = (): void => updateCount();
  const onDialogCancel = (event: Event): void => {
    event.preventDefault();
    pendingDelete = null;
    closeDialog();
  };
  const onDialogClick = (event: Event): void => {
    if (event.target === el.dialog) {
      pendingDelete = null;
      closeDialog();
    }
  };
  const onDeleteCancel = (): void => {
    pendingDelete = null;
    closeDialog();
  };
  const onDeleteConfirm = (): void => { void confirmDelete(); };
  const onLock = (event: Event): void => {
    const locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false;
    if (locked) resetPrivateState();
    else if (el.section && !el.section.hidden) void refresh();
  };
  const onAccountState = (event: Event): void => {
    const state = (event as CustomEvent<{ state?: unknown }>).detail?.state;
    if (state === 'logged_out' || state === 'unpaired') resetPrivateState();
  };

  el.form.addEventListener('submit', onSubmit);
  el.cancelEdit.addEventListener('click', onCancelEdit);
  el.text.addEventListener('input', onTextInput);
  el.dialog.addEventListener('cancel', onDialogCancel);
  el.dialog.addEventListener('click', onDialogClick);
  el.deleteCancel.addEventListener('click', onDeleteCancel);
  el.deleteConfirm.addEventListener('click', onDeleteConfirm);
  win?.addEventListener('shell-lock-changed', onLock);
  win?.addEventListener('wa-state-change', onAccountState);
  updateCount();
  render();

  const controller: QuickRepliesSettingsController = {
    refresh,
    dispose(): void {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      el.form.removeEventListener('submit', onSubmit);
      el.cancelEdit.removeEventListener('click', onCancelEdit);
      el.text.removeEventListener('input', onTextInput);
      el.dialog.removeEventListener('cancel', onDialogCancel);
      el.dialog.removeEventListener('click', onDialogClick);
      el.deleteCancel.removeEventListener('click', onDeleteCancel);
      el.deleteConfirm.removeEventListener('click', onDeleteConfirm);
      win?.removeEventListener('shell-lock-changed', onLock);
      win?.removeEventListener('wa-state-change', onAccountState);
      closeDialog();
      if (activeController === controller) activeController = null;
    },
  };
  activeController = controller;
  return controller;
}
