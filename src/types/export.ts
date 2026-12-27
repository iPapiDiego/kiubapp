/** Tipos compartidos por la exportación a PDF de mensajes elegidos. */

export type ExportDirection = 'ltr' | 'rtl';

/** Origen de la foto: original/vista previa ya en disco, o miniatura incrustada. */
export type ExportPhotoSource = 'local' | 'thumb';

/** Foto incluida en el documento; `source` decide si se reduce o va a tamaño natural. */
export interface ExportPhoto {
  url: string;
  alt: string;
  source: ExportPhotoSource;
}

/** Entrada de foto resuelta localmente antes de construir el documento. */
export interface ExportPhotoInput {
  url: string;
  source: ExportPhotoSource;
}

/** Resultado de mirar la caché privada sin descargar (solo lectura local). */
export interface ExportCachedPhoto {
  url: string;
  kind: 'preview' | 'original';
}

/** Cita mostrada dentro de un mensaje exportado. */
export interface ExportQuote {
  sender: string;
  text: string;
}

/** Reacción con su recuento (siempre 1 o más). */
export interface ExportReaction {
  emoji: string;
  count: number;
}

/** Tarjeta de vista previa de un enlace, sin descargar nada. */
export interface ExportLink {
  title: string;
  description: string | null;
  domain: string;
}

/** Un mensaje ya formateado para la zona de impresión. */
export interface ExportEntry {
  id: string;
  author: string;
  clock: string;
  /** Texto de un mensaje de texto; se pinta con RichText, nunca como HTML. */
  text: string | null;
  /** Pie de foto o texto de un mensaje con multimedia; se pinta con RichText. */
  caption: string | null;
  direction: ExportDirection;
  quoted: ExportQuote | null;
  edited: boolean;
  forwarded: string | null;
  reactions: ExportReaction[];
  photo: ExportPhoto | null;
  /** Línea para multimedia sin foto: «Vídeo · clip.mp4», «Encuesta», etc. */
  mediaLine: string | null;
  link: ExportLink | null;
  /** Texto tan largo que puede continuar en la página siguiente. */
  long: boolean;
}

export interface ExportDay {
  key: string;
  label: string;
  entries: ExportEntry[];
}

export interface ExportDocument {
  chatName: string;
  /** Fecha de exportación ya formateada en español. */
  exportedAt: string;
  days: ExportDay[];
  count: number;
}
