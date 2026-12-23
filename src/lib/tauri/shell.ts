import { invoke } from '@tauri-apps/api/core';
import type { ShellPanel, WindowMaterial, WindowTheme, WindowTransparency } from '../../types/shell';

/** Selecciona el panel visible del shell. */
export function showPanel(panel: ShellPanel): Promise<void> {
  return invoke('show_panel', { panel });
}
/** Sincroniza la apariencia nativa con el scheme resuelto del tema o «Sistema». */
export function setWindowTheme(theme: WindowTheme): Promise<void> {
  return invoke('set_window_theme', { theme });
}
/** Aplica un material nativo permitido al shell. */
export function setWindowMaterial(material: WindowMaterial, transparency?: WindowTransparency): Promise<void> {
  return invoke('set_window_material', { material, transparency });
}
