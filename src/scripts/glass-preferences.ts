import type { WindowMaterial } from '../types/shell';

export const GLASS_INTENSITY_KEY = 'glass-intensity';
export const GLASS_TRANSPARENCY_KEY = 'glass-transparency';
export const DEFAULT_GLASS_TRANSPARENCY = 60;
export const GLASS_MATERIAL_KEY = 'glass-material';
export const GLASS_EXTREME_KEY = 'glass-extreme';
export const DEFAULT_GLASS_INTENSITY = 50;

/** Opciones nativas permitidas para el selector de materiales de macOS. */
export const GLASS_MATERIALS = [
  ['under-window', 'Under Window'], ['under-page', 'Under Page'], ['sheet', 'Sheet'],
  ['titlebar', 'Titlebar'], ['window-background', 'Window Background'],
  ['content-background', 'Content Background'], ['tooltip', 'Tooltip'],
  ['full-screen-ui', 'Full Screen UI'], ['menu', 'Menu'], ['popover', 'Popover'],
  ['sidebar', 'Sidebar'], ['hud', 'HUD Window'], ['none', 'Ninguno (transparente total)'],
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

/** Restaura un porcentaje entero; migra la antigua intensidad con el sentido invertido. */
export function parseGlassTransparency(value: string | null, legacy: string | null = null): number {
  if (value !== null) {
    if (!/^\d+$/.test(value)) return DEFAULT_GLASS_TRANSPARENCY;
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 100 ? parsed : DEFAULT_GLASS_TRANSPARENCY;
  }
  if (legacy !== null && /^-?\d+(?:\.\d+)?$/.test(legacy)) {
    // La intensidad anterior era 0.85–1.15; el punto medio conserva el aspecto recomendado.
    return Math.max(0, Math.min(100, Math.round(60 - (clampGlassIntensity(Number(legacy)) - 50) * 0.3)));
  }
  return DEFAULT_GLASS_TRANSPARENCY;
}

/** Rechaza materiales desconocidos y recupera el predeterminado del tema. */
export function parseGlassMaterial(value: string | null): GlassMaterialPreference {
  return GLASS_MATERIALS.some(([id]) => id === value) ? value as GlassMaterialPreference : 'auto';
}

/** La transparencia extrema es opcional y está apagada por defecto. */
export function parseGlassExtreme(value: string | null): boolean {
  return value === 'on';
}

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* El ajuste sigue activo en memoria. */ }
}

/** Réplica de la curva CSS efectiva y del desvanecimiento del material nativo. */
export function effectiveGlassTransparency(value: number, style: string): number {
  const bounded = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 60;
  const offset = style === 'satin' ? -12 : style === 'arctic' ? 12 : 0;
  return Math.round(Math.max(0, Math.min(100, bounded + offset * Math.max(0, Math.min(1, (100 - bounded) / 40)))));
}
export function nativeGlassAlpha(value: number): number {
  return Math.max(0, Math.min(1, (100 - Math.max(0, Math.min(100, value))) / 75));
}

/** Conecta controles accesibles y aplica sus valores sin recargar la ventana. */
export function setupGlassPreferences(): void {
  const section = document.getElementById('desktop-glass-controls');
  const slider = document.getElementById('glass-transparency') as HTMLInputElement | null;
  const output = document.getElementById('glass-transparency-value');
  const material = document.getElementById('glass-material') as HTMLSelectElement | null;
  if (!section || !slider || !material) return;
  let pendingFrame = 0;
  const updateLabel = (value: number): void => {
    slider.value = String(value);
    slider.setAttribute('aria-valuenow', String(value));
    slider.setAttribute('aria-valuetext', `${value} %`);
    if (output) output.textContent = `${value} %`;
  };
  const applyTransparency = (value: number): void => {
    updateLabel(value);
    document.documentElement.style.setProperty('--glass-transparency', String(value / 100));
    window.dispatchEvent(new Event('wa-glass-change'));
  };
  const stored = read(GLASS_TRANSPARENCY_KEY);
  const legacy = read(GLASS_INTENSITY_KEY);
  let explicit = stored !== null || legacy !== null;
  const themeDefault = (): number => {
    const value = Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--theme-glass-transparency-default'));
    return Number.isFinite(value) ? Math.max(0, Math.min(100, Math.round(value * 100))) : DEFAULT_GLASS_TRANSPARENCY;
  };
  const initial = explicit ? parseGlassTransparency(stored, legacy) : themeDefault();
  if (explicit) applyTransparency(initial);
  else updateLabel(initial);
  if (stored === null && legacy !== null) write(GLASS_TRANSPARENCY_KEY, String(initial));
  material.value = parseGlassMaterial(read(GLASS_MATERIAL_KEY));
  const extremeToggle = document.getElementById('glass-extreme-toggle');
  let extreme = parseGlassExtreme(read(GLASS_EXTREME_KEY));
  const applyExtreme = (value: boolean): void => {
    document.documentElement.dataset.glassExtreme = value ? 'on' : 'off';
    if (extremeToggle) extremeToggle.setAttribute('aria-checked', String(value));
  };
  applyExtreme(extreme);
  extremeToggle?.addEventListener('click', () => {
    extreme = !extreme;
    write(GLASS_EXTREME_KEY, extreme ? 'on' : 'off');
    applyExtreme(extreme);
    window.dispatchEvent(new Event('wa-glass-change'));
  });
  const syncVisibility = (): void => {
    section.hidden = document.documentElement.dataset.windowBackdrop !== 'desktop';
    if (!explicit) {
      updateLabel(themeDefault());
    }
  };
  syncVisibility();
  window.addEventListener('wa-theme-preference', syncVisibility);
  slider.addEventListener('input', () => {
    const value = Math.max(0, Math.min(100, Math.round(Number(slider.value))));
    slider.setAttribute('aria-valuenow', String(value));
    slider.setAttribute('aria-valuetext', `${value} %`);
    if (output) output.textContent = `${value} %`;
    explicit = true;
    write(GLASS_TRANSPARENCY_KEY, String(value));
    cancelAnimationFrame(pendingFrame);
    pendingFrame = requestAnimationFrame(() => applyTransparency(value));
  });
  material.addEventListener('change', () => {
    const selected = parseGlassMaterial(material.value);
    material.value = selected;
    write(GLASS_MATERIAL_KEY, selected);
    window.dispatchEvent(new CustomEvent('wa-window-material', { detail: selected }));
  });
}
