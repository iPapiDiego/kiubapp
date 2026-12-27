/** Dos ConversationPane reales: izquierdo con «a», derecho con «b» (activo). */
import { element, emptyConversation, invokeOverrides, invokes, messagesByChat, mount, roots, wait, type Mounted } from './mount';

// Importaciones dinámicas: el compilador de runas se registra al cargar './mount'.
const bus = await import('../../../src/scripts/conversation-bus');
const { chatActions } = await import('../../../src/scripts/chat-actions.svelte');
const { messageSelection } = await import('../../../src/scripts/message-selection.svelte');
const { mediaUi, setDroppedFor } = await import('../../../src/scripts/conversation-media-state.svelte');
const { audioPlayer } = await import('../../../src/scripts/audio-player');

export * from './mount';
export { bus, chatActions, messageSelection, mediaUi, setDroppedFor, audioPlayer };

import type { Chat } from '../../../src/types/wa';
export const PANE = 'src/components/whatsapp/conversation/ConversationPane.svelte';
export const chat = (jid: string): { jid: string; name: string; kind: Chat['kind'] } =>
  ({ jid, name: 'Chat ' + jid, kind: 'direct' });
export const attachment = (batchId: string): any => ({ batchId, index: 0, name: 'f.png', kind: 'image', size: 1, preview: null });
const mounted: Mounted[] = [];

export async function single(jid = 'a'): Promise<Mounted> {
  const left = await mount(PANE, { side: 'left' }, { isPanel: true });
  mounted.push(left);
  bus.selectConversation(chat(jid));
  await wait(30);
  return left;
}
export async function split(a = 'a', b = 'b'): Promise<{ left: Mounted; right: Mounted }> {
  const left = await single(a);
  const right = await mount(PANE, { side: 'right' }, { isPanel: true });
  mounted.push(right);
  bus.openBeside(chat(b));
  await wait(30);
  return { left, right };
}
/** Props del compositor; falla con un mensaje claro si el panel no lo pinta. */
export function composer(panel: Mounted): any {
  const props = panel.props('Composer');
  if (!props) throw new Error('El panel no pinta su compositor');
  return props;
}
export async function reset(): Promise<void> {
  for (const panel of mounted.splice(0).reverse()) panel.stop();
  chatActions.cancelEdit(); chatActions.close(); messageSelection.clear();
  mediaUi.viewer = null; setDroppedFor(null, []); mediaUi.dragging = false;
  audioPlayer.reset();
  bus.resetConversationPanels();
  roots.length = 0; invokes.length = 0; messagesByChat.clear(); invokeOverrides.clear();
  emptyConversation.hidden = false; (document as any).activeElement = element();
  await wait(1);
}
