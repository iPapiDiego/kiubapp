/** Reglas de la interfaz para el nombre e icono; Rust vuelve a validarlas. */
const HIDDEN = /[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/u;

export function nameError(raw: string): string | null {
  const name = raw.trim();
  if (!name || [...name].length > 30 || HIDDEN.test(name)) {
    return 'El nombre debe tener entre 1 y 30 caracteres visibles.';
  }
  return null;
}

export function customIconUrl(bytes: number[] | null): string | null {
  if (!bytes) return null;
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/png;base64,${btoa(binary)}`;
}
