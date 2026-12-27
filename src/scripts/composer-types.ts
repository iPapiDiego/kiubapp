import type { Attachment, Chat, Message } from '../types/wa';
import type { SendKind } from './conversation-media';
import type { QuickReplyRepository } from './quick-replies-store';
import type { VoiceRecorderController } from './voice-recorder.svelte';

/** Ventanas de los envíos nuevos que abre el cuadro. */
export type RichSendKind = 'poll' | 'location' | 'contact' | 'sticker';

/** Todo lo que se puede elegir en el menú del botón +. */
export type ComposerMenuKind = SendKind | 'poll' | 'location' | 'contact';

export interface ComposerProps {
  /** Chat de este cuadro: las ventanas fijan aquí su destino al abrirse. */
  chatJid?: string;
  chatKind?: Chat['kind'];
  /** Raíz del panel para buscar su búsqueda, capas y foco sin salir de él. */
  getRoot?: () => ParentNode | null;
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
  onundo?: (event: KeyboardEvent) => boolean;
  /** Repositorio inyectable en pruebas; en la app usa chats.db. */
  quickReplies?: QuickReplyRepository;
}
