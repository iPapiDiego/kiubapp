/** Tipos que `wa_open_document` (Rust, `open_extension`) sabe abrir; deben coincidir. */
export const OPENABLE_DOCUMENT_MIMES = [
  'application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json',
] as const;

export function canOpenDocument(mime: string | undefined): boolean {
  const base = mime?.split(';')[0] ?? '';
  return (OPENABLE_DOCUMENT_MIMES as readonly string[]).includes(base);
}

/** `[nombre, extensión]`: así el nombre se trunca y la extensión queda a la vista. */
export function splitFileName(name: string): [string, string] {
  const extension = /(?<=.)\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0] ?? '';
  return [name.slice(0, name.length - extension.length), extension];
}
