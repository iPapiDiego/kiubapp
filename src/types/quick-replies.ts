/** Frase rápida privada guardada en chats.db (cifrada en este equipo). */
export interface QuickReply {
  id: string;
  shortcut: string;
  text: string;
}

/** Datos para crear (sin id) o editar una frase rápida. */
export interface QuickReplySaveParams {
  id?: string | null;
  shortcut: string;
  text: string;
}
