/** Referencias del DOM de Ajustes > Chats > Frases rápidas. */
export interface QuickReplySettingsElements {
  section: HTMLElement | null;
  form: HTMLFormElement;
  shortcut: HTMLInputElement;
  text: HTMLTextAreaElement;
  submit: HTMLButtonElement;
  cancelEdit: HTMLButtonElement;
  status: HTMLElement;
  count: HTMLElement;
  list: HTMLUListElement;
  empty: HTMLElement;
  dialog: HTMLDialogElement;
  deleteText: HTMLElement;
  deleteCancel: HTMLButtonElement;
  deleteConfirm: HTMLButtonElement;
}

export const QUICK_REPLY_ACTION_BUTTON =
  'glass-button min-h-9 rounded-full px-gutter-sm py-1 font-label text-label-sm text-on-surface ' +
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ' +
  'disabled:cursor-default disabled:opacity-40';

export function findQuickReplySettingsElements(doc: Document): QuickReplySettingsElements | null {
  const byId = <T extends HTMLElement>(id: string): T | null =>
    doc.getElementById(id) as T | null;
  const form = byId<HTMLFormElement>('quick-reply-form');
  const shortcut = byId<HTMLInputElement>('quick-reply-shortcut');
  const text = byId<HTMLTextAreaElement>('quick-reply-text');
  const submit = byId<HTMLButtonElement>('quick-reply-submit');
  const cancelEdit = byId<HTMLButtonElement>('quick-reply-cancel-edit');
  const status = byId<HTMLElement>('quick-reply-status');
  const count = byId<HTMLElement>('quick-reply-count');
  const list = byId<HTMLUListElement>('quick-replies-list');
  const empty = byId<HTMLElement>('quick-replies-empty');
  const dialog = byId<HTMLDialogElement>('quick-reply-delete-dialog');
  const deleteText = byId<HTMLElement>('quick-reply-delete-text');
  const deleteCancel = byId<HTMLButtonElement>('quick-reply-delete-cancel');
  const deleteConfirm = byId<HTMLButtonElement>('quick-reply-delete-confirm');
  if (
    !form || !shortcut || !text || !submit || !cancelEdit || !status || !count ||
    !list || !empty || !dialog || !deleteText || !deleteCancel || !deleteConfirm
  ) {
    return null;
  }
  return {
    section: byId<HTMLElement>('settings-section-chats'),
    form, shortcut, text, submit, cancelEdit, status, count, list, empty,
    dialog, deleteText, deleteCancel, deleteConfirm,
  };
}
