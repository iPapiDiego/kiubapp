import type { WindowMaterial } from '../types/shell';

export const GLASS_INTENSITY_KEY = 'glass-intensity';
export const GLASS_MATERIAL_KEY = 'glass-material';
export const DEFAULT_GLASS_INTENSITY = 50;

/** Opciones nativas permitidas para el selector de materiales de macOS. */
export const GLASS_MATERIALS = [
  ['under-window', 'Under Window'], ['under-page', 'Under Page'], ['sheet', 'Sheet'],
  ['titlebar', 'Titlebar'], ['window-background', 'Window Background'],
  ['content-background', 'Content Background'], ['tooltip', 'Tooltip'],
  ['full-screen-ui', 'Full Screen UI'], ['menu', 'Menu'], ['popover', 'Popover'],
  ['sidebar', 'Sidebar'], ['hud', 'HUD Window'],
] as const satisfies readonly (readonly [WindowMaterial, string])[];

export type GlassMaterialPreference = 'auto' | (typeof GLASS_MATERIALS)[number][0];

/** Limita la intensidad a los pasos enteros que admite el control. */
export function clampGlassIntensity(value: number): number {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, Math.round(value))) : DEFAULT_GLASS_INTENSITY;
}

/** Descarta cadenas no numéricas antes de limitar una preferencia guardada. */
export function parseGlassIntensity(value: string | null): number {
  if (value === null || !/^-?\d+(?:\.\d+)?$/.test(value)) return DEFAULT_GLASS_INTENSITY;
  return clampGlassIntensity(Number(value));
}

/** Rechaza materiales desconocidos y recupera el predeterminado del tema. */
export function parseGlassMaterial(value: string | null): GlassMaterialPreference {
  return GLASS_MATERIALS.some(([id]) => id === value) ? value as GlassMaterialPreference : 'auto';
}

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* El ajuste sigue activo en memoria. */ }
}

/** Conecta controles accesibles y aplica sus valores sin recargar la ventana. */
export function setupGlassPreferences(): void {
  const section = document.getElementById('desktop-glass-controls');
  const slider = document.getElementById('glass-intensity') as HTMLInputElement | null;
  const output = document.getElementById('glass-intensity-value');
  const material = document.getElementById('glass-material') as HTMLSelectElement | null;
  if (!section || !slider || !material) return;
  const applyIntensity = (value: number): void => {
    const intensity = clampGlassIntensity(value);
    slider.value = String(intensity);
    slider.setAttribute('aria-valuetext', `${intensity} %`);
    if (output) output.textContent = `${intensity} %`;
    document.documentElement.style.setProperty('--glass-intensity', String(intensity / 100));
  };
  applyIntensity(parseGlassIntensity(read(GLASS_INTENSITY_KEY)));
  material.value = parseGlassMaterial(read(GLASS_MATERIAL_KEY));
  const syncVisibility = (): void => {
    section.hidden = document.documentElement.dataset.windowBackdrop !== 'desktop';
  };
  syncVisibility();
  window.addEventListener('wa-theme-preference', syncVisibility);
  slider.addEventListener('input', () => {
    const value = clampGlassIntensity(Number(slider.value));
    applyIntensity(value);
    write(GLASS_INTENSITY_KEY, String(value));
  });
  material.addEventListener('change', () => {
    const selected = parseGlassMaterial(material.value);
    material.value = selected;
    write(GLASS_MATERIAL_KEY, selected);
    window.dispatchEvent(new CustomEvent('wa-window-material', { detail: selected }));
  });
}
