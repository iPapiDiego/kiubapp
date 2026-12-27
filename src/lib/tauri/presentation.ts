import { invoke } from '@tauri-apps/api/core';

/** Lee la copia de Rust del modo presentación (también con la app bloqueada). */
export const getPresentationMode = (): Promise<boolean> => invoke('get_presentation_mode');

/** Guarda en Rust el modo presentación y devuelve lo que quedó guardado. */
export const setPresentationMode = (active: boolean): Promise<boolean> =>
  invoke('set_presentation_mode', { active });
