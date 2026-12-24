import type { WindowMaterial } from '../types/shell';
import { parseTheme, resolveTheme } from './themes';

export const GLASS_STORAGE_KEY = 'glass';
export const GLASS_INTENSITY_KEY = 'glass-intensity';
export const GLASS_TRANSPARENCY_KEY = 'glass-transparency';
export const DEFAULT_GLASS_TRANSPARENCY = 60;
export const GLASS_MATERIAL_KEY = 'glass-material';
export const GLASS_EXTREME_KEY = 'glass-extreme';
export const DEFAULT_GLASS_INTENSITY = 50;
/** Mapa JSON con las preferencias de cristal guardadas por tema. */
export const GLASS_THEMES_KEY = 'glass-themes';

export type GlassStyle = 'satin' | 'translucent' | 'arctic';

/** Opciones nativas permitidas para el selector de materiales de macOS. */
export const GLASS_MATERIALS = [
  ['under-window', 'Ventana'], ['under-page', 'Página'], ['sheet', 'Panel'],
  ['titlebar', 'Barra de título'], ['window-background', 'Fondo de ventana'],
  ['content-background', 'Fondo de contenido'], ['tooltip', 'Ayuda'],
  ['full-screen-ui', 'Pantalla completa'], ['menu', 'Menú'], ['popover', 'Ventana emergente'],
  ['sidebar', 'Barra lateral'], ['hud', 'Acrílico'], ['none', 'Sin efecto'],
] as const satisfies readonly (readonly [WindowMaterial, string])[];

/**
 * «Acrílico» es el material nativo `hud`: macOS lo mantiene con alfa 1, así que el
 * fondo siempre se ve desenfocado y la transparencia solo cambia el velo CSS.
 * Se reutiliza el identificador para respetar las preferencias ya guardadas.
 */
export const ACRYLIC_MATERIAL = 'hud' satisfies WindowMaterial;

export type GlassMaterialPreference = 'auto' | (typeof GLASS_MATERIALS)[number][0];

/** Explica qué se verá detrás de la ventana con el efecto elegido. */
export function glassMaterialNote(material: GlassMaterialPreference): string {
  if (material === ACRYLIC_MATERIAL) return 'El fondo se ve desenfocado a cualquier transparencia.';
  if (material === 'none') return 'Sin desenfoque: lo que haya detrás se ve nítido.';
  if (material === 'auto') return 'Usa el efecto que define el tema.';
  return 'Efecto avanzado: a más transparencia, el fondo puede verse nítido.';
}

/** Preferencias guardadas de un tema; cada campo ausente usa el valor del mockup. */
export interface ThemeGlassPreferences {
  style?: GlassStyle;
  transparency?: number;
  extreme?: boolean;
  material?: GlassMaterialPreference;
}

/** Preferencias efectivas de un tema tras resolver sus valores por defecto. */
export interface ResolvedThemeGlassPreferences {
  style: GlassStyle;
  transparency: number;
  extreme: boolean;
  material: GlassMaterialPreference;
}

export type ThemeGlassPreferenceMap = Record<string, ThemeGlassPreferences>;

/** Opciones del controlador de preferencias de cristal. */
export interface GlassPreferencesOptions {
  /** Devuelve el tema efectivo activo (resuelve «Sistema» y prefers-color-scheme). */
  getTheme?: () => string;
}

export interface GlassPreferencesController {
  /** Reaplica los valores del tema efectivo a `<html>` y a los controles. */
  applyActiveTheme: () => void;
}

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

/** Comprueba si un valor es un estilo de ventana permitido. */
export function isGlassStyle(value: unknown): value is GlassStyle {
  return value === 'satin' || value === 'translucent' || value === 'arctic';
}

/** Estilo de ventana válido o translúcido (neutro) por defecto. */
export function parseGlassStyle(value: unknown): GlassStyle {
  return isGlassStyle(value) ? value : 'translucent';
}

function read(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}
function write(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* El ajuste sigue activo en memoria. */ }
}
function removeKey(key: string): void {
  try {
    if (typeof localStorage.removeItem === 'function') localStorage.removeItem(key);
  } catch { /* Almacenamiento no disponible. */ }
}

function strictTransparency(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 && value <= 100 ? value : undefined;
  }
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return undefined;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 100 ? parsed : undefined;
}

function cleanEntry(raw: unknown): ThemeGlassPreferences {
  const entry: ThemeGlassPreferences = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return entry;
  const value = raw as Record<string, unknown>;
  if (isGlassStyle(value.style)) entry.style = value.style;
  const transparency = strictTransparency(value.transparency);
  if (transparency !== undefined) entry.transparency = transparency;
  if (typeof value.extreme === 'boolean') entry.extreme = value.extreme;
  if (value.material === 'auto' || GLASS_MATERIALS.some(([id]) => id === value.material)) {
    entry.material = value.material as GlassMaterialPreference;
  }
  return entry;
}

/** Lee y valida el mapa completo de preferencias por tema; lo inválido se descarta. */
export function readThemeGlassPreferences(): ThemeGlassPreferenceMap {
  const raw = read(GLASS_THEMES_KEY);
  if (raw === null) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const map: ThemeGlassPreferenceMap = {};
    for (const [theme, value] of Object.entries(parsed as Record<string, unknown>)) {
      const entry = cleanEntry(value);
      if (Object.keys(entry).length > 0) map[theme] = entry;
    }
    return map;
  } catch {
    return {};
  }
}

function writeMap(map: ThemeGlassPreferenceMap): void {
  if (Object.keys(map).length === 0) {
    removeKey(GLASS_THEMES_KEY);
    return;
  }
  write(GLASS_THEMES_KEY, JSON.stringify(map));
}

/** Preferencias guardadas de un tema (vacío si nunca se ajustó o no es válido). */
export function getThemeGlassPreferences(theme: string): ThemeGlassPreferences {
  return readThemeGlassPreferences()[theme] ?? {};
}

/** Guarda un cambio parcial para un tema y conserva el resto de temas. */
export function saveThemeGlassPreference(theme: string, patch: ThemeGlassPreferences): void {
  const clean = cleanEntry(patch);
  if (Object.keys(clean).length === 0) return;
  const map = readThemeGlassPreferences();
  map[theme] = { ...(map[theme] ?? {}), ...clean };
  writeMap(map);
}

/** Elimina las preferencias guardadas de un tema (vuelve a su mockup). */
export function resetThemeGlassPreferences(theme: string): void {
  const map = readThemeGlassPreferences();
  delete map[theme];
  writeMap(map);
}

function legacyTransparency(legacy: string): number | undefined {
  if (!/^-?\d+(?:\.\d+)?$/.test(legacy)) return undefined;
  const intensity = clampGlassIntensity(Number(legacy));
  return Math.max(0, Math.min(100, Math.round(60 - (intensity - 50) * 0.3)));
}

const LEGACY_KEYS = [
  GLASS_STORAGE_KEY,
  GLASS_TRANSPARENCY_KEY,
  GLASS_INTENSITY_KEY,
  GLASS_MATERIAL_KEY,
  GLASS_EXTREME_KEY,
];

/**
 * Migra las antiguas preferencias globales SOLO al tema efectivo activo.
 * Cada valor se valida por separado; los inválidos se descartan sin romper el resto.
 */
export function migrateLegacyGlassPreferences(activeTheme: string): void {
  const legacyStyle = read(GLASS_STORAGE_KEY);
  const legacyValue = read(GLASS_TRANSPARENCY_KEY);
  const legacyIntensity = read(GLASS_INTENSITY_KEY);
  const legacyMaterial = read(GLASS_MATERIAL_KEY);
  const legacyExtreme = read(GLASS_EXTREME_KEY);
  if (
    legacyStyle === null && legacyValue === null && legacyIntensity === null &&
    legacyMaterial === null && legacyExtreme === null
  ) {
    return;
  }
  const map = readThemeGlassPreferences();
  const entry: ThemeGlassPreferences = { ...(map[activeTheme] ?? {}) };
  if (entry.style === undefined && isGlassStyle(legacyStyle)) entry.style = legacyStyle;
  if (entry.transparency === undefined) {
    const value = legacyValue !== null
      ? strictTransparency(legacyValue)
      : legacyIntensity !== null
        ? legacyTransparency(legacyIntensity)
        : undefined;
    if (value !== undefined) entry.transparency = value;
  }
  if (entry.material === undefined && legacyMaterial !== null) {
    const material = legacyMaterial === 'auto' ? 'auto' : parseGlassMaterialStrict(legacyMaterial);
    if (material !== null) entry.material = material;
  }
  if (entry.extreme === undefined && (legacyExtreme === 'on' || legacyExtreme === 'off')) {
    entry.extreme = legacyExtreme === 'on';
  }
  if (Object.keys(entry).length > 0) map[activeTheme] = entry;
  writeMap(map);
  LEGACY_KEYS.forEach(removeKey);
}

function parseGlassMaterialStrict(value: string): GlassMaterialPreference | null {
  return GLASS_MATERIALS.some(([id]) => id === value) ? value as GlassMaterialPreference : null;
}

function computedValue(name: string): string {
  try {
    if (typeof getComputedStyle !== 'function') return '';
    const element = typeof document === 'undefined' ? null : document.documentElement;
    return getComputedStyle(element as Element).getPropertyValue(name);
  } catch {
    return '';
  }
}

/** Transparencia por defecto del tema activo según `--theme-glass-transparency-default`. */
export function themeDefaultTransparency(): number {
  const parsed = Number.parseFloat(computedValue('--theme-glass-transparency-default'));
  return Number.isFinite(parsed) ? Math.max(0, Math.min(100, Math.round(parsed * 100))) : DEFAULT_GLASS_TRANSPARENCY;
}

/** Material por defecto del tema activo según `--window-material`. */
export function themeDefaultMaterial(): GlassMaterialPreference {
  const raw = computedValue('--window-material').trim();
  return raw === 'auto' || GLASS_MATERIALS.some(([id]) => id === raw)
    ? raw as GlassMaterialPreference
    : 'auto';
}

/** Resuelve las preferencias efectivas de un tema aplicando sus valores de mockup. */
export function resolveThemeGlassPreferences(
  theme: string,
  entry: ThemeGlassPreferences = getThemeGlassPreferences(theme),
): ResolvedThemeGlassPreferences {
  return {
    style: entry.style ?? 'translucent',
    transparency: entry.transparency ?? themeDefaultTransparency(),
    extreme: entry.extreme ?? false,
    material: entry.material ?? themeDefaultMaterial(),
  };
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

const GLASS_BADGES: Record<GlassStyle, string> = {
  satin: 'Cristal Satinado',
  translucent: 'Cristal Translúcido',
  arctic: 'Cristal Ártico',
};
const GLASS_NOTES: Record<GlassStyle, string> = {
  satin: 'Desenfoque suave',
  translucent: 'Desenfoque medio',
  arctic: 'Alta claridad',
};
/** En Linux el desenfoque lo decide el escritorio: estos estilos solo cambian el velo. */
const LINUX_GLASS_NOTES: Record<GlassStyle, string> = {
  satin: 'Menos transparente',
  translucent: 'Equilibrado',
  arctic: 'Más transparente',
};

function activeThemeFromStorage(): string {
  const preference = parseTheme(read('theme'));
  let prefersDark = false;
  try {
    prefersDark = typeof window !== 'undefined' && typeof window.matchMedia === 'function' &&
      Boolean(window.matchMedia('(prefers-color-scheme: dark)').matches);
  } catch {
    prefersDark = false;
  }
  return resolveTheme(preference, prefersDark);
}

/** Conecta controles accesibles y aplica los valores del tema activo sin recargar. */
export function setupGlassPreferences(options: GlassPreferencesOptions = {}): GlassPreferencesController {
  const section = document.getElementById('desktop-glass-controls');
  const slider = document.getElementById('glass-transparency') as HTMLInputElement | null;
  const output = document.getElementById('glass-transparency-value');
  const material = document.getElementById('glass-material') as HTMLSelectElement | null;
  if (!section || !slider || !material) return { applyActiveTheme: () => {} };
  const extremeToggle = document.getElementById('glass-extreme-toggle');
  const badge = document.getElementById('glass-badge');
  const resetButton = document.getElementById('glass-reset');
  const styleButtons = typeof document.querySelectorAll === 'function'
    ? [...document.querySelectorAll<HTMLButtonElement>('[data-glass-option]')]
    : [];
  const root = document.documentElement;
  const materialNote = document.getElementById('glass-material-note');
  const showMaterialNote = (value: GlassMaterialPreference): void => {
    if (materialNote) materialNote.textContent = glassMaterialNote(value);
  };
  const getTheme = options.getTheme ?? activeThemeFromStorage;
  let pendingFrame = 0;

  const updateLabel = (value: number): void => {
    slider.value = String(value);
    slider.setAttribute('aria-valuenow', String(value));
    slider.setAttribute('aria-valuetext', `${value} %`);
    if (output) output.textContent = `${value} %`;
  };

  const syncControls = (resolved: ResolvedThemeGlassPreferences): void => {
    updateLabel(resolved.transparency);
    material.value = resolved.material;
    showMaterialNote(resolved.material);
    if (extremeToggle) extremeToggle.setAttribute('aria-checked', String(resolved.extreme));
    styleButtons.forEach((button) => {
      const option = parseGlassStyle(button.dataset.glassOption ?? null);
      const active = option === resolved.style;
      button.setAttribute('aria-pressed', String(active));
      const caption = button.querySelector<HTMLElement>('[data-glass-caption]');
      const notes = root.classList?.contains('platform-linux') ? LINUX_GLASS_NOTES : GLASS_NOTES;
      if (caption) caption.textContent = active ? 'Activo' : notes[option];
    });
    if (badge) badge.textContent = GLASS_BADGES[resolved.style];
  };

  const applyActiveTheme = (): void => {
    const theme = getTheme();
    migrateLegacyGlassPreferences(theme);
    const entry = getThemeGlassPreferences(theme);
    const resolved = resolveThemeGlassPreferences(theme, entry);
    if (pendingFrame) {
      cancelAnimationFrame(pendingFrame);
      pendingFrame = 0;
    }
    root.dataset.glass = resolved.style;
    root.dataset.glassExtreme = resolved.extreme ? 'on' : 'off';
    if (typeof root.style?.setProperty === 'function') {
      if (entry.transparency !== undefined) {
        root.style.setProperty('--glass-transparency', String(entry.transparency / 100));
      } else if (typeof root.style.removeProperty === 'function') {
        root.style.removeProperty('--glass-transparency');
      }
    }
    syncControls(resolved);
    section.hidden = root.dataset.windowBackdrop !== 'desktop';
  };

  styleButtons.forEach((button) => {
    button.addEventListener('click', () => {
      const theme = getTheme();
      saveThemeGlassPreference(theme, { style: parseGlassStyle(button.dataset.glassOption ?? null) });
      applyActiveTheme();
      window.dispatchEvent(new Event('wa-glass-change'));
    });
  });

  slider.addEventListener('input', () => {
    const raw = Number(slider.value);
    const value = Number.isFinite(raw) ? Math.max(0, Math.min(100, Math.round(raw))) : 0;
    slider.setAttribute('aria-valuenow', String(value));
    slider.setAttribute('aria-valuetext', `${value} %`);
    if (output) output.textContent = `${value} %`;
    const theme = getTheme();
    saveThemeGlassPreference(theme, { transparency: value });
    cancelAnimationFrame(pendingFrame);
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = 0;
      if (getTheme() !== theme) return;
      root.style.setProperty('--glass-transparency', String(value / 100));
      window.dispatchEvent(new Event('wa-glass-change'));
    });
  });

  extremeToggle?.addEventListener('click', () => {
    const theme = getTheme();
    const resolved = resolveThemeGlassPreferences(theme);
    saveThemeGlassPreference(theme, { extreme: !resolved.extreme });
    applyActiveTheme();
    window.dispatchEvent(new Event('wa-glass-change'));
  });

  material.addEventListener('change', () => {
    const theme = getTheme();
    const selected = parseGlassMaterial(material.value);
    material.value = selected;
    showMaterialNote(selected);
    saveThemeGlassPreference(theme, { material: selected });
    window.dispatchEvent(new CustomEvent('wa-window-material', { detail: selected }));
  });

  resetButton?.addEventListener('click', () => {
    const theme = getTheme();
    resetThemeGlassPreferences(theme);
    applyActiveTheme();
    const resolved = resolveThemeGlassPreferences(theme);
    window.dispatchEvent(new Event('wa-glass-change'));
    window.dispatchEvent(new CustomEvent('wa-window-material', { detail: resolved.material }));
  });

  window.addEventListener('wa-theme-preference', applyActiveTheme);
  applyActiveTheme();
  return { applyActiveTheme };
}
