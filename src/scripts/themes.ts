/**
 * Registro tipado de temas de la aplicación.
 *
 * Para añadir un tema: crea `src/styles/themes/<id>.css` con todos los tokens del
 * contrato (`docs/THEMES.md`), añade aquí su entrada y refleja `id → scheme` en
 * `public/theme-init.js` (hay una prueba que comprueba que coinciden).
 */

export type ThemeScheme = 'light' | 'dark';

/** Origen del fondo de la ventana: prisma propio del tema o escritorio transparente. */
export type ThemeBackdrop = 'prism' | 'desktop';

export interface ThemeDefinition {
  /** Identificador usado en `html[data-theme]` y en `localStorage`. */
  id: string;
  /** Nombre visible en Ajustes. */
  label: string;
  /** Descripción corta que acompaña al nombre en Ajustes. */
  note: string;
  /** Esquema claro/oscuro: controla `html[data-scheme]`, `color-scheme` y las variantes `dark:`. */
  scheme: ThemeScheme;
  /** Fondo de la ventana: `prism` pinta `.prism-backdrop`; `desktop` deja ver el escritorio. */
  backdrop: ThemeBackdrop;
  /** Colores de vista previa de la tarjeta en Ajustes. */
  swatches: readonly string[];
  /** Tema que elige «Sistema» cuando el SO pide este esquema. */
  systemDefault?: boolean;
}

export const THEMES = [
  {
    id: 'light',
    label: 'Claro',
    note: 'Fondo claro y nítido',
    scheme: 'light',
    backdrop: 'prism',
    swatches: ['#f6fbf3', '#006033', '#c5eccc', '#181d18'],
    systemDefault: true,
  },
  {
    id: 'dark',
    label: 'Oscuro',
    note: 'Superficie oscura',
    scheme: 'dark',
    backdrop: 'prism',
    swatches: ['#0f1510', '#7bda9a', '#2c4e36', '#dfe4dc'],
    systemDefault: true,
  },
  {
    id: 'grafito-oscuro',
    label: 'Grafito oscuro',
    note: 'Cristal gris plomo esmerilado',
    scheme: 'dark',
    backdrop: 'desktop',
    swatches: ['#191c1f', '#7bda9a', '#000000', '#dfe4dc'],
    systemDefault: false,
  },
  {
    id: 'oled',
    label: 'OLED',
    note: 'Negro puro con reflejos en los bordes',
    scheme: 'dark',
    backdrop: 'desktop',
    swatches: ['#000000', '#7bda9a', '#2c4e36', '#dfe4dc'],
    systemDefault: false,
  },
  {
    id: 'cristal-oscuro',
    label: 'Cristal oscuro',
    note: 'Prisma luminoso de alta transparencia',
    scheme: 'dark',
    backdrop: 'desktop',
    swatches: ['#091411', '#7bda9a', '#2c4e36', '#dfe4dc'],
    systemDefault: false,
  },
  {
    id: 'cristal-puro',
    label: 'Cristal puro',
    note: 'Ultra transparente sobre fondo Tahoe',
    scheme: 'dark',
    backdrop: 'desktop',
    swatches: ['#0a1018', '#7bda9a', '#ffffff', '#dfe4dc'],
    systemDefault: false,
  },
  {
    id: 'macos',
    label: 'Liquid Glass macOS',
    note: 'Cristal luminoso con refracción Tahoe',
    scheme: 'dark',
    backdrop: 'desktop',
    swatches: ['#0c1626', '#7bda9a', '#a858ff', '#dfe4dc'],
    systemDefault: false,
  },
] as const satisfies readonly ThemeDefinition[];

export type ThemeId = (typeof THEMES)[number]['id'];
export type ThemePreference = ThemeId | 'system';
export type ResolvedTheme = ThemeId;

/** Identificador de la opción «Sistema». */
export const SYSTEM_THEME = 'system' as const;
/** Tema al que se vuelve si la preferencia guardada no es válida. */
export const DEFAULT_THEME: ThemeId = 'light';

/** Devuelve la lista ordenada de temas registrados. */
export function listThemes(): readonly ThemeDefinition[] {
  return THEMES;
}

/** Busca un tema registrado por su identificador. */
export function getTheme(id: string | null | undefined): ThemeDefinition | undefined {
  if (!id) return undefined;
  return THEMES.find((theme) => theme.id === id);
}

/** Comprueba si un valor es el identificador de un tema registrado. */
export function isThemeId(value: string | null | undefined): value is ThemeId {
  return typeof value === 'string' && THEMES.some((theme) => theme.id === value);
}

/**
 * Valida una preferencia guardada: devuelve el id si sigue registrado, «system»
 * o el tema claro por defecto cuando el valor falta o ya no existe.
 */
export function parseTheme(value: string | null): ThemePreference {
  if (value === SYSTEM_THEME || isThemeId(value)) return value;
  return DEFAULT_THEME;
}

/** Devuelve el tema claro u oscuro que usa «Sistema» para el esquema indicado. */
export function systemThemeFor(scheme: ThemeScheme): ThemeId {
  const explicit = THEMES.find((theme) => theme.scheme === scheme && theme.systemDefault);
  if (explicit) return explicit.id;
  const fallback = THEMES.find((theme) => theme.scheme === scheme);
  return fallback ? fallback.id : DEFAULT_THEME;
}

/** Resuelve la preferencia a un tema efectivo; «system» sigue `prefers-color-scheme`. */
export function resolveTheme(pref: ThemePreference, prefersDark: boolean): ResolvedTheme {
  if (pref === SYSTEM_THEME) return systemThemeFor(prefersDark ? 'dark' : 'light');
  return isThemeId(pref) ? pref : DEFAULT_THEME;
}

/** Esquema claro/oscuro de un tema (claro si el id no existe). */
export function themeScheme(id: string | null | undefined): ThemeScheme {
  return getTheme(id)?.scheme ?? 'light';
}

/** Fondo de ventana de un tema (`desktop` si no existe el id). */
export function themeBackdrop(id: string | null | undefined): ThemeBackdrop {
  return getTheme(id)?.backdrop ?? 'prism';
}

/** Atributos que hay que aplicar en `<html>` para una preferencia de tema. */
export function resolveThemeAttributes(
  pref: ThemePreference,
  prefersDark: boolean,
): { theme: ResolvedTheme; scheme: ThemeScheme } {
  const theme = resolveTheme(pref, prefersDark);
  return { theme, scheme: themeScheme(theme) };
}
