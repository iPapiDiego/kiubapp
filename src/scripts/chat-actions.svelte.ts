import {
  waChatPermissions, waDeleteMessage, waEditMessage, waPinMessage,
} from '../lib/tauri/message-actions';
import { isTauriRuntime } from '../lib/platform';
import type { ChatPermissions, DeleteScope, DemoChange, PinDuration } from '../types/message-actions';
import type { Message } from '../types/wa';
import { onAccountChange } from './account-reset';
import { editableText } from './action-rules';
import { messagePreview } from './conversation-logic';
import { currentConversation } from './conversation-bus';
import { announce } from './forward.svelte';
import { messageSelection } from './message-selection.svelte';

export type ActionDialog =
  | { type: 'delete'; messages: Message[] }
  | { type: 'pin'; message: Message }
  | { type: 'info'; message: Message };

let dialog = $state.raw<ActionDialog | null>(null);
let editing = $state.raw<Message | null>(null);
let permissions = $state.raw<ChatPermissions>({ admin: false, can_pin: false });
let pinnedId = $state<string | null>(null);
let pinnedByChat = $state<Record<string, string | null>>({});
/** Grupo cuyos permisos están cargados, y el que se está consultando. */
let permissionsJid = $state<string | null>(null);
let loadingJid: string | null = null;
let permissionRequest = 0;
let generation = 0;

const isGroup = (jid: string): boolean => jid.endsWith('@g.us');
const demo = (change: DemoChange): void => {
  window.dispatchEvent(new CustomEvent<DemoChange>('wa-demo-change', { detail: change }));
};

async function remove(message: Message, scope: DeleteScope): Promise<void> {
  if (isTauriRuntime()) {
    await waDeleteMessage({ chat_jid: message.chat_jid, message_id: message.id, scope });
    return;
  }
  demo({ type: 'deleted', chat_jid: message.chat_jid, id: message.id, removed: scope === 'me' });
  if (scope === 'everyone') {
    demo({ type: 'edit', message: { ...message, kind: 'deleted', text: null, caption: null, media: null, quoted: null, link: null } });
  }
}

export const chatActions = {
  get dialog() { return dialog; },
  get editing() { return editing; },
  /** Edición en curso si es de este chat; el compositor de otro panel no la ve. */
  editingFor(jid: string): Message | null {
    return editing && editing.chat_jid === jid ? editing : null;
  },
  get permissions() { return permissions; },
  get pinnedId() {
    const activeJid = currentConversation()?.jid;
    if (activeJid) {
      const stored = pinnedByChat[activeJid];
      if (stored !== undefined) return stored;
    }
    return pinnedId;
  },
  pinnedFor(jid: string): string | null { return pinnedByChat[jid] ?? null; },
  setPinned(id: string | null, jid?: string | null): void {
    if (jid) {
      pinnedByChat = { ...pinnedByChat, [jid]: id };
      const activeJid = currentConversation()?.jid;
      if (activeJid && activeJid !== jid) return;
    }
    pinnedId = id;
  },
  /** Aún no se sabe qué permite este chat. */
  permissionsPending(jid: string): boolean { return isGroup(jid) && permissionsJid !== jid; },
  /**
   * Solo al abrir el menú de un mensaje o el diálogo de eliminar, nunca al abrir
   * el chat. El sidecar guarda la respuesta del grupo 10 minutos. Mientras llega
   * se conserva la anterior del mismo grupo.
   */
  async loadPermissions(jid: string): Promise<void> {
    if (loadingJid === jid) return;
    const current = ++permissionRequest;
    if (permissionsJid !== jid) {
      permissionsJid = null;
      permissions = { admin: false, can_pin: !isGroup(jid) };
    }
    if (!isGroup(jid)) return;
    if (!isTauriRuntime()) { permissions = { admin: true, can_pin: true }; permissionsJid = jid; return; }
    loadingJid = jid;
    let next: ChatPermissions = { admin: false, can_pin: false };
    try {
      next = await waChatPermissions(jid);
    } catch { /* Sin respuesta no se ofrece nada que requiera permiso. */ }
    if (current !== permissionRequest) return;
    loadingJid = null;
    permissions = next;
    permissionsJid = jid;
  },
  open(next: ActionDialog): void { dialog = next; },
  close(): void { dialog = null; },
  startEdit(message: Message): void { editing = message; },
  cancelEdit(): void { editing = null; },
  /** Devuelve falso si no se pudo: el redactor conserva lo escrito. */
  async saveEdit(text: string, jid?: string | null): Promise<boolean> {
    const message = jid ? (editing && editing.chat_jid === jid ? editing : null) : editing;
    if (!message) return false;
    if (!text.trim() || text === editableText(message)) {
      if (editing?.id === message.id) editing = null;
      return true;
    }
    try {
      if (isTauriRuntime()) {
        await waEditMessage({
          chat_jid: message.chat_jid, message_id: message.id, text, sent_at: message.timestamp,
        });
      } else {
        const field = message.kind === 'text' ? { text } : { caption: text };
        demo({ type: 'edit', message: { ...message, ...field, edited: true } });
      }
    } catch {
      announce('No se pudo editar. Puede que haya pasado el plazo o no haya conexión.', true);
      return false;
    }
    if (editing?.id === message.id) editing = null;
    return true;
  },
  /** Elimina uno a uno; un fallo no detiene a los demás. Solo tras confirmar. */
  async remove(messages: readonly Message[], scope: DeleteScope): Promise<void> {
    dialog = null;
    const current = generation;
    let failed = 0;
    for (const message of messages) {
      // Al bloquear o cambiar de chat no se elimina nada más.
      if (current !== generation) return;
      try { await remove(message, scope); } catch { failed += 1; }
    }
    if (current !== generation) return;
    messageSelection.clear();
    if (failed > 0) {
      announce(failed === 1 ? 'No se pudo eliminar 1 mensaje.' : `No se pudieron eliminar ${failed} mensajes.`, true);
    } else {
      announce(messages.length === 1 ? 'Mensaje eliminado' : `${messages.length} mensajes eliminados`);
    }
  },
  async pin(message: Message, duration: PinDuration): Promise<void> {
    dialog = null;
    try {
      if (isTauriRuntime()) {
        await waPinMessage({ chat_jid: message.chat_jid, message_id: message.id, duration_s: duration });
      } else {
        demo({ type: 'pinned', pinned: duration ? { id: message.id, preview: messagePreview(message) } : null });
      }
      announce(duration ? 'Mensaje fijado' : 'Fijado quitado');
    } catch {
      announce(duration ? 'No se pudo fijar el mensaje.' : 'No se pudo quitar el fijado.', true);
    }
  },
  /** Cambiar de chat, bloquear o cambiar de cuenta cierra todo sin enviar. */
  reset(): void {
    generation += 1;
    dialog = null;
    editing = null;
    pinnedId = null;
    pinnedByChat = {};
    permissionRequest += 1;
    permissionsJid = null;
    loadingJid = null;
    permissions = { admin: false, can_pin: false };
  },
};

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('shell-lock-changed', (event) => {
    if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) chatActions.reset();
  });
  onAccountChange((change) => { if (change.type === 'reset') chatActions.reset(); });
}
