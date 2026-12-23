import { onNotificationClick, takeNotificationChat } from '../lib/tauri/notifications';

/** Espera máxima a que la lista de chats vuelva tras desbloquear o arrancar. */
const ATTEMPTS = 25;
const RETRY_MS = 200;

export interface NotificationOpenDeps {
  take: () => Promise<string | null>;
  isListed: (jid: string) => boolean;
  open: (jid: string) => void;
  wait: () => Promise<void>;
}

/** Recoge el chat del aviso pulsado y lo abre cuando ya figura en la lista. */
export async function openPendingChat(deps: NotificationOpenDeps): Promise<void> {
  const jid = await deps.take();
  if (!jid) return;
  for (let attempt = 0; attempt < ATTEMPTS && !deps.isListed(jid); attempt += 1) {
    await deps.wait();
  }
  deps.open(jid);
}

/** Atiende los clics en avisos, incluidos los que esperaban a que se escriba el PIN. */
export async function setupNotificationOpen(): Promise<void> {
  const { getChatsStore } = await import('./chats-store.svelte');
  const store = getChatsStore(true);
  const run = (): void => {
    void openPendingChat({
      take: takeNotificationChat,
      isListed: (jid) => store.findChat(jid) !== null,
      // El shell ya navega a la sección correcta con este evento.
      open: (chatJid) =>
        window.dispatchEvent(new CustomEvent('wa-chat-open', { detail: { chatJid } })),
      wait: () => new Promise((resolve) => setTimeout(resolve, RETRY_MS)),
    }).catch(() => {});
  };
  await onNotificationClick(run);
  window.addEventListener('shell-lock-changed', run);
  run();
}
