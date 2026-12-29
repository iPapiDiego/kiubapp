/** Tipos que `wa_open_document` (Rust, `open_extension`) sabe abrir por MIME directo. */
export const OPENABLE_DOCUMENT_MIMES = [
  'application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json',
] as const;

/** OOXML sin macros que Rust valida como ZIP antes de abrir. */
export const OPENABLE_OFFICE_MIMES = [
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
] as const;

const GENERIC_DOCUMENT_MIMES = new Set([
  '', 'application/octet-stream', 'binary/octet-stream', 'application/unknown',
  'application/x-unknown', 'application/x-download',
]);

const OPENABLE_EXTENSIONS = new Set([
  'pdf', 'txt', 'md', 'csv', 'json', 'docx', 'xlsx', 'pptx',
]);

export type DocumentKind =
  | 'pdf' | 'word' | 'excel' | 'powerpoint' | 'text' | 'compressed' | 'other';

export interface DocumentTypeInfo {
  kind: DocumentKind;
  label: string;
  initials: string;
}

const TYPE_INFO: Record<DocumentKind, DocumentTypeInfo> = {
  pdf: { kind: 'pdf', label: 'PDF', initials: 'PDF' },
  word: { kind: 'word', label: 'Word', initials: 'DOC' },
  excel: { kind: 'excel', label: 'Excel', initials: 'XLS' },
  powerpoint: { kind: 'powerpoint', label: 'PowerPoint', initials: 'PPT' },
  text: { kind: 'text', label: 'Texto', initials: 'TXT' },
  compressed: { kind: 'compressed', label: 'Comprimido', initials: 'ZIP' },
  other: { kind: 'other', label: 'Otro', initials: 'FILE' },
};

function mimeBase(mime: string | undefined): string {
  return (mime ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

function kindFromExtension(name: string | undefined): DocumentKind {
  const extension = /\.([A-Za-z0-9]{1,8})$/.exec(name ?? '')?.[1]?.toLowerCase() ?? '';
  if (extension === 'pdf') return 'pdf';
  if (['doc', 'docx', 'docm', 'odt', 'rtf'].includes(extension)) return 'word';
  if (['xls', 'xlsx', 'xlsm', 'ods'].includes(extension)) return 'excel';
  if (['ppt', 'pptx', 'pptm', 'odp'].includes(extension)) return 'powerpoint';
  if (['txt', 'md', 'csv', 'json', 'log', 'xml', 'yaml', 'yml', 'ini', 'tsv'].includes(extension)) return 'text';
  if (['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'tgz', 'zst'].includes(extension)) return 'compressed';
  return 'other';
}

function kindFromMime(base: string): DocumentKind | null {
  if (base === 'application/pdf') return 'pdf';
  if (base === 'application/msword'
    || base === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    || base === 'application/vnd.ms-word.document.macroenabled.12'
    || base === 'application/vnd.oasis.opendocument.text'
    || base === 'application/rtf' || base === 'text/rtf') return 'word';
  if (base === 'application/vnd.ms-excel'
    || base === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    || base === 'application/vnd.ms-excel.sheet.macroenabled.12'
    || base === 'application/vnd.oasis.opendocument.spreadsheet') return 'excel';
  if (base === 'application/vnd.ms-powerpoint'
    || base === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    || base === 'application/vnd.ms-powerpoint.presentation.macroenabled.12'
    || base === 'application/vnd.oasis.opendocument.presentation') return 'powerpoint';
  if (base.startsWith('text/') || base === 'application/json' || base === 'application/xml') return 'text';
  if (base === 'application/zip' || base === 'application/x-zip-compressed'
    || base === 'application/x-rar-compressed' || base === 'application/vnd.rar'
    || base === 'application/x-7z-compressed' || base === 'application/gzip'
    || base === 'application/x-gzip' || base === 'application/x-tar'
    || base === 'application/x-bzip2' || base === 'application/x-xz'
    || base === 'application/zstd') return 'compressed';
  return null;
}

/** Tipo visible de un documento: primero por MIME y, si es genérico, por extensión. */
export function documentType(mime: string | undefined, fileName?: string): DocumentTypeInfo {
  const base = mimeBase(mime);
  if (!GENERIC_DOCUMENT_MIMES.has(base)) {
    return TYPE_INFO[kindFromMime(base) ?? 'other'];
  }
  return TYPE_INFO[kindFromExtension(fileName)];
}

/** Indica si `wa_open_document` puede abrir el archivo (sin macros ni formatos antiguos). */
export function canOpenDocument(mime: string | undefined, fileName?: string): boolean {
  const base = mimeBase(mime);
  if ((OPENABLE_DOCUMENT_MIMES as readonly string[]).includes(base)
    || (OPENABLE_OFFICE_MIMES as readonly string[]).includes(base)) return true;
  if (base === 'application/octet-stream' || base === 'binary/octet-stream') {
    const extension = /\.([A-Za-z0-9]{1,8})$/.exec(fileName ?? '')?.[1]?.toLowerCase() ?? '';
    return OPENABLE_EXTENSIONS.has(extension);
  }
  return false;
}

/** En macOS nativa la vista previa del sistema solo se pide si no es «ver una vez». */
export function canRequestDocumentPreview(options: {
  native: boolean; platform: string; viewOnce?: boolean;
}): boolean {
  return options.native && options.platform === 'macos' && options.viewOnce !== true;
}

/** `[nombre, extensión]`: así el nombre se trunca y la extensión queda a la vista. */
export function splitFileName(name: string): [string, string] {
  const extension = /(?<=.)\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0] ?? '';
  return [name.slice(0, name.length - extension.length), extension];
}
