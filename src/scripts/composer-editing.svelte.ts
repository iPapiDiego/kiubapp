import { tick, untrack } from 'svelte';
import type { Message } from '../types/wa';
import { editableText } from './action-rules';

interface EditingOptions {
  editing: () => Message | null;
  getText: () => string;
  setText: (value: string) => void;
  /** Borrador guardado actual; puede cambiar mientras se edita (deshacer envío). */
  getDraft?: () => string;
  getArea: () => HTMLTextAreaElement | null;
  autosize: () => void;
  stopTyping: () => void;
  closeMenus: () => void;
  save: (text: string) => Promise<boolean> | undefined;
}

/**
 * Sesión de edición del compositor: al entrar aparta el borrador, al salir lo
 * devuelve y mientras dura el guardado no admite otro envío.
 */
export function createComposerEditing(options: EditingOptions) {
  let draftBefore = '';
  let editingId: string | null = null;
  let saving = $state(false);

  // Entrar en edición aparta el borrador; salir (guardar o Esc) lo devuelve.
  $effect(() => {
    const current = options.editing();
    const id = current?.id ?? null;
    if (id === editingId) return;
    untrack(() => {
      const leaving = editingId !== null && id === null;
      if (editingId === null) draftBefore = options.getText();
      editingId = id;
      options.stopTyping();
      options.closeMenus();
      const next = current
        ? editableText(current)
        : leaving ? (options.getDraft?.() || draftBefore) : draftBefore;
      options.setText(next);
      void tick().then(() => {
        options.autosize();
        const area = options.getArea();
        area?.focus();
        const end = options.getText().length;
        area?.setSelectionRange(end, end);
      });
    });
  });

  async function saveEdit(): Promise<void> {
    if (saving || !options.getText().trim()) return;
    saving = true;
    await options.save(options.getText());
    saving = false;
  }

  return {
    get saving() { return saving; },
    saveEdit,
  };
}

interface RestoreOptions {
  /** Chat de este cuadro; si falta, atiende cualquier aviso sin jid o de cualquier chat. */
  jid?: string;
  getText: () => string;
  isEditing: () => boolean;
  getDraft: () => string;
  setText: (value: string) => void;
  autosize: () => void;
}

/** Al descartar un adjunto fallido o deshacer un envío, su texto vuelve al cuadro. */
export function watchDraftRestore(options: RestoreOptions): void {
  $effect(() => {
    const restore = (event: Event): void => {
      const detail = (event as CustomEvent<{ replace?: boolean; jid?: string }>).detail;
      if (options.jid && detail?.jid && detail.jid !== options.jid) return;
      const replace = detail?.replace;
      if ((options.getText() && !replace) || options.isEditing()) return;
      options.setText(options.getDraft());
      void tick().then(options.autosize);
    };
    window.addEventListener('wa-draft-restored', restore);
    return () => window.removeEventListener('wa-draft-restored', restore);
  });
}
