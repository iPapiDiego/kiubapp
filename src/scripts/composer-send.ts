import { tick } from 'svelte';
import type { SendKind } from './conversation-media';

interface Options {
  editing: () => boolean;
  hasAttachments: () => boolean;
  getText: () => string;
  setText: (value: string) => void;
  getArea: () => HTMLTextAreaElement | null;
  getDraft: () => string;
  outgoing: () => { text: string };
  saveEdit: () => Promise<void>;
  stopTyping: () => void;
  autosize: () => void;
  closeEmoji: () => void;
  closeMedia: () => void;
  markSent: () => void;
  readonly onchange: (value: string) => void;
  readonly onsend: (text: string) => void;
  readonly onsenddropped: ((kind: SendKind) => Promise<boolean>) | undefined;
}

/** Envío del compositor: edición, texto con menciones y bandeja de adjuntos. */
export function createComposerSend(options: Options) {
  function submit(): void {
    if (options.editing()) {
      void options.saveEdit();
      return;
    }
    if (options.hasAttachments()) {
      options.markSent();
      void sendTray();
      return;
    }
    const outgoing = options.outgoing();
    if (!outgoing.text.trim()) return;
    options.stopTyping();
    options.markSent();
    options.onsend(outgoing.text);
    options.setText('');
    options.onchange('');
    options.closeEmoji();
    const area = options.getArea();
    if (area) area.style.height = 'auto';
  }

  async function sendTray(): Promise<void> {
    const sendDropped = options.onsenddropped;
    if (!sendDropped) return;
    options.stopTyping();
    options.closeEmoji();
    options.closeMedia();
    // No bloquea nada mientras sube: la bandeja se vacía en el acto y el orden lo lleva la cola.
    // El envío toma el texto del borrador antes de su primera espera.
    const sending = sendDropped('document');
    options.setText(options.getDraft());
    void tick().then(options.autosize);
    await sending;
  }

  return { submit, sendTray };
}
