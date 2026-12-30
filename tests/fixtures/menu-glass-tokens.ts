/**
 * Modelo de la superficie de menús y diálogos para las pruebas.
 *
 * Lee los tokens de cada tema y la fórmula de `src/styles/glass-menu.css`
 * (equivalente al CSS: tinte, tono, acento, velo, opacidad viva, filtro de
 * backdrop y resaltado) para calcular el color renderizado y el contraste
 * resultante sin depender de un navegador.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const ROOT = join(import.meta.dir, '../..');
export const readRepo = (path: string): string => readFileSync(join(ROOT, path), 'utf8');
export const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

export type Rgb = [number, number, number];
export type Where = 'webWhite' | 'webBlack' | 'deskWhite' | 'deskBlack';
export type Style = 'satin' | 'translucent' | 'arctic';

export const THEMES = ['light', 'dark', 'grafito-oscuro', 'oled', 'cristal-oscuro', 'cristal-puro', 'macos'] as const;
export type Theme = (typeof THEMES)[number];
export const DESKTOP_THEMES = ['grafito-oscuro', 'oled', 'cristal-oscuro', 'cristal-puro', 'macos'] as const;
export const ACCENTS = ['theme', 'green', 'blue', 'teal', 'purple', 'pink', 'orange'] as const;
export const TONES = ['neutral', 'night', 'forest', 'violet', 'wine'] as const;
export const LEVELS = [0, 0.3, 0.6, 0.8, 1] as const;
export const STYLES: readonly { name: Style; offset: number }[] = [
  { name: 'satin', offset: -0.12 },
  { name: 'translucent', offset: 0 },
  { name: 'arctic', offset: 0.12 },
];
export const WHERES: readonly Where[] = ['webWhite', 'webBlack', 'deskWhite', 'deskBlack'];

export const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));
export const mix = (a: Rgb, b: Rgb, weight: number): Rgb =>
  a.map((channel, index) => channel * weight + b[index]! * (1 - weight)) as Rgb;

export function parseHex(value: string): Rgb {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
  if (!hex) throw new Error(`Color no hexadecimal: ${value}`);
  return [0, 2, 4].map((offset) => parseInt(hex[1]!.slice(offset, offset + 2), 16)) as Rgb;
}
export function rgbToHex(rgb: Rgb): string {
  return `#${rgb.map((channel) => Math.round(channel).toString(16).padStart(2, '0')).join('')}`;
}
const linear = (channel: number): number => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
export const luminance = (rgb: Rgb): number =>
  0.2126 * linear(rgb[0]!) + 7152 / 10000 * linear(rgb[1]!) + 0.0722 * linear(rgb[2]!);
export function contrast(a: Rgb, b: Rgb): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}
/** Mezcla un color consigo mismo opaco: `rgb` con alfa `alpha` sobre `background`. */
export const over = (foreground: Rgb, alpha: number, background: Rgb): Rgb =>
  mix(foreground, background, alpha);

const menuCss = stripComments(readRepo('src/styles/glass-menu.css'));
const desktopCss = stripComments(readRepo('src/styles/desktop-glass.css'));
const accentCss = stripComments(readRepo('src/styles/accent.css'));
const themeCssCache = new Map<Theme, string>();

export function themeCss(theme: Theme): string {
  let css = themeCssCache.get(theme);
  if (!css) {
    css = stripComments(readRepo(`src/styles/themes/${theme}.css`));
    themeCssCache.set(theme, css);
  }
  return css;
}

export function parseDeclarations(css: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of css.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    map.set(match[1]!, match[2]!.replace(/\s+/g, ' ').trim());
  }
  return map;
}

export function themeRoot(theme: Theme): Map<string, string> {
  const css = themeCss(theme);
  const start = css.indexOf(`html[data-theme="${theme}"]`);
  if (start < 0) throw new Error(`Falta el bloque raíz de ${theme}`);
  // El bloque raíz acaba en la primera llave de cierre sin anidar.
  let depth = 0;
  let end = start;
  for (let index = css.indexOf('{', start); index < css.length; index += 1) {
    if (css[index] === '{') depth += 1;
    else if (css[index] === '}') {
      depth -= 1;
      if (depth === 0) { end = index; break; }
    }
  }
  return parseDeclarations(css.slice(start, end));
}

export function resolvedHex(map: Map<string, string>, name: string): string {
  let value = map.get(name) ?? '';
  for (let guard = 0; guard < 8 && value.startsWith('var('); guard += 1) {
    const match = value.match(/^var\((--[a-z0-9-]+)(?:,\s*([\s\S]+))?\)$/);
    if (!match) break;
    value = map.get(match[1]!) ?? match[2]?.trim() ?? '';
  }
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`Token no hexadecimal ${name}: ${value}`);
  return value;
}

function pct(source: string, pattern: RegExp, name: string): number {
  const match = source.match(pattern);
  if (!match?.[1]) throw new Error(`No se encontró ${name} en el CSS`);
  return Number(match[1]) / 100;
}
function num(source: string, pattern: RegExp, name: string): number {
  const match = source.match(pattern);
  if (!match?.[1]) throw new Error(`No se encontró ${name} en el CSS`);
  return Number(match[1]);
}
function hexToken(source: string, pattern: RegExp, name: string): Rgb {
  const match = source.match(pattern);
  if (!match?.[1]) throw new Error(`No se encontró ${name} en el CSS`);
  return parseHex(match[1]);
}

/** Valores por defecto y constantes leídos de las hojas de estilo. */
export const CSS = {
  toneMix: pct(menuCss, /--glass-menu-tone-mix:\s*var\(--theme-glass-menu-tone-mix,\s*([\d.]+)%\)/, 'tone mix'),
  accentMix: pct(menuCss, /--glass-menu-accent-mix:\s*var\(--theme-glass-menu-accent-mix,\s*([\d.]+)%\)/, 'accent mix'),
  o60: pct(menuCss, /--glass-menu-fade-o:\s*var\(--theme-glass-menu-o,\s*([\d.]+)%\)/, 'o60 por defecto'),
  denseAdd: pct(menuCss, /var\(--glass-menu-fade-o\)\s*\+\s*([\d.]+)%\)/, 'dense-o por defecto'),
  endO: pct(menuCss, /--glass-menu-end-o:\s*var\(--theme-glass-menu-end-o,\s*([\d.]+)%\)/, 'opacidad final por defecto'),
  focusMix: pct(menuCss, /--glass-menu-focus-mix:\s*var\(--theme-glass-menu-focus-mix,\s*([\d.]+)%\)/, 'focus mix'),
  focusO: pct(menuCss, /--glass-menu-focus-o:\s*var\(--theme-glass-menu-focus-o,\s*([\d.]+)%\)/, 'focus o'),
  staticO: pct(menuCss, /--glass-menu-opacity:\s*var\(--theme-glass-menu-static-o,\s*(?:var\(--theme-glass-menu-o,\s*)?([\d.]+)%/, 'opacidad fija'),
  dialogO: pct(menuCss, /--theme-glass-dialog-o,\s*([\d.]+)%/, 'diálogo o'),
  brightness: num(menuCss, /brightness\(var\(--theme-glass-menu-brightness,\s*([\d.]+)\)\)/, 'brightness'),
  contrast: num(menuCss, /contrast\(var\(--theme-glass-menu-contrast,\s*([\d.]+)\)\)/, 'contrast'),
  saturationMul: num(menuCss, /--glass-menu-saturation:\s*calc\(var\(--desktop-saturation, var\(--theme-glass-saturation, 100%\)\) \* ([\d.]+)\)/, 'multiplicador de saturación'),
  lightFocusPrimary: pct(menuCss, /html\[data-scheme='light'\][\s\S]*?--glass-menu-focus-color:\s*color-mix\(in srgb, var\(--color-primary\)\s*([\d.]+)%/, 'foco claro'),
  lightError: hexToken(menuCss, /html\[data-scheme='light'\][\s\S]*?--glass-menu-error:\s*var\(--theme-glass-menu-error,\s*(#[0-9a-f]{6})\)/, 'rojo claro'),
  darkDanger: hexToken(menuCss, /:root \{[\s\S]*?--glass-menu-danger-focus-bg:\s*var\(--theme-glass-menu-danger-focus-bg,\s*(#[0-9a-f]{6})\)/, 'peligro oscuro'),
  lightDanger: hexToken(menuCss, /html\[data-scheme='light'\][\s\S]*?--glass-menu-danger-focus-bg:\s*var\(--theme-glass-menu-danger-focus-bg,\s*(#[0-9a-f]{6})\)/, 'peligro claro'),
  mutedMix: pct(menuCss, /--glass-menu-muted:\s*var\(--theme-glass-menu-muted,\s*color-mix\(in srgb, var\(--color-on-surface-variant\)\s*([\d.]+)%/, 'mezcla muted'),
  errorMix: pct(menuCss, /--glass-menu-error:\s*var\(--theme-glass-menu-error,\s*color-mix\(in srgb, var\(--color-error\)\s*([\d.]+)%/, 'mezcla error'),
  errorIconMix: pct(menuCss, /--glass-menu-error-icon:\s*var\(--theme-glass-menu-error-icon,\s*color-mix\(in srgb, var\(--color-error\)\s*([\d.]+)%/, 'mezcla icono error'),
  primaryMix: pct(menuCss, /--glass-menu-primary:\s*var\(--theme-glass-menu-primary,\s*color-mix\(in srgb, var\(--color-primary\)\s*([\d.]+)%/, 'mezcla primary'),
  cpDense: pct(themeCss('cristal-puro'), /--theme-glass-menu-veil:[^;]*--desktop-dense\)\s*\*\s*([\d.]+)%/, 'velo del menú negro'),
  cpWhite: pct(themeCss('cristal-puro'), /--theme-glass-menu-veil:[^;]*rgb\(255 255 255 \/ ([\d.]+)%\)/, 'velo del menú blanco'),
  cpBubbleWhite: pct(themeCss('cristal-puro'), /--cp-15:\s*color-mix\(in srgb, #000000 var\(--cp-dense\), rgb\(255 255 255 \/ ([\d.]+)%\)\)/, 'blanco de la burbuja (cp-15)'),
  styleOffsets: {
    satin: num(desktopCss, /\[data-glass='satin'\]:root \{[^}]*--desktop-style-offset:\s*(-?[\d.]+)/, 'offset satin'),
    arctic: num(desktopCss, /\[data-glass='arctic'\]:root \{[^}]*--desktop-style-offset:\s*(-?[\d.]+)/, 'offset arctic'),
  },
  blurs: {
    base: num(desktopCss, /--desktop-blur:\s*([\d.]+)px;/, 'desktop blur'),
    satin: num(desktopCss, /\[data-glass='satin'\]:root \{[^}]*--desktop-blur:\s*([\d.]+)px/, 'blur satin'),
    arctic: num(desktopCss, /\[data-glass='arctic'\]:root \{[^}]*--desktop-blur:\s*([\d.]+)px/, 'blur arctic'),
    menuUsesDesktop: /--glass-menu-blur:\s*var\(--desktop-blur/.test(menuCss),
    menuUsesSaturation: /--glass-menu-saturation:\s*var\(--desktop-saturation/.test(menuCss),
  },
  extremes: {
    menuUsesDense: /--glass-menu-panel-o:[\s\S]*?var\(--desktop-dense\)/.test(menuCss),
    menuUsesFade: /--glass-menu-panel-o:[\s\S]*?var\(--desktop-fade\)/.test(menuCss),
    menuUsesExtreme: /data-glass-extreme='on'[\s\S]*?--glass-menu-shadow/.test(menuCss),
    menuUsesSpecular: /data-specular='off'[\s\S]*?--glass-menu-shadow:\s*none/.test(menuCss),
  },
  filter: {
    white: clamp01((((num(menuCss, /brightness\(var\(--theme-glass-menu-brightness,\s*([\d.]+)\)\)/, 'brightness'))
      - 0.5) * num(menuCss, /contrast\(var\(--theme-glass-menu-contrast,\s*([\d.]+)\)\)/, 'contrast') + 0.5)) * 255,
    black: clamp01(((0 - 0.5)
      * num(menuCss, /contrast\(var\(--theme-glass-menu-contrast,\s*([\d.]+)\)\)/, 'contrast') + 0.5)) * 255,
  },
  menuCss,
  desktopCss,
};
export const FILTERED_WHITE: Rgb = [CSS.filter.white, CSS.filter.white, CSS.filter.white];
export const FILTERED_BLACK: Rgb = [CSS.filter.black, CSS.filter.black, CSS.filter.black];

/** Brillo del filtro del tema (0.42 por defecto; Grafito/OLED 0.38 para AA sobre fotos claras). */
export function menuThemeBrightness(theme: Theme): number {
  const raw = themeRoot(theme).get('--theme-glass-menu-brightness');
  const value = raw === undefined ? CSS.brightness : Number(raw);
  if (!Number.isFinite(value)) throw new Error(`Brillo de menú no válido en ${theme}: ${raw}`);
  return value;
}

// Paletas de acento y tonos (accent.css).
const ACCENT_PALETTES: Record<string, Record<string, string>> = {};
for (const id of ACCENTS) {
  if (id === 'theme') continue;
  const block = accentCss.match(new RegExp(`html\\[data-accent='${id}'\\] \\{([^}]*)\\}`))?.[1] ?? '';
  ACCENT_PALETTES[id] = Object.fromEntries(
    [...block.matchAll(/--accent-([a-z-]+):\s*(#[0-9a-f]{6});/gi)].map((match) => [match[1]!, match[2]!.toLowerCase()]),
  );
}
const TONE_COLORS: Record<string, Rgb | null> = { neutral: null };
for (const id of TONES) {
  if (id === 'neutral') continue;
  const hex = accentCss.match(new RegExp(`html\\[data-glass-tone='${id}'\\] \\{ --glass-tone: (#[0-9a-f]{6}); \\}`))?.[1];
  if (!hex) throw new Error(`Falta el tono ${id} en accent.css`);
  TONE_COLORS[id] = parseHex(hex);
}

export type Accent = (typeof ACCENTS)[number];
export type Tone = (typeof TONES)[number];

export interface MenuOptions {
  /** Simula un tema nuevo: ignora todos los --theme-glass-menu-* del tema. */
  ignoreMenuTokens?: boolean;
}

export interface MenuInfo {
  theme: Theme;
  accent: Accent;
  tone: Tone;
  scheme: 'light' | 'dark';
  desktop: boolean;
  surface: Rgb;
  text: Rgb;
  muted: Rgb;
  primaryIcon: Rgb;
  error: Rgb;
  errorIcon: Rgb;
  focusColor: Rgb;
  focusAlpha: number;
  danger: Rgb;
  o60: number;
  o0: number;
  endO: number;
  staticO: number;
  dialogMin: number;
  veil: boolean;
  veilBlack: number;
  veilWhite: number;
  brightness: number;
  veilColor: Rgb;
  windowVeil: number;
  alphaAt: (transparency: number, offset?: number) => number;
  dialogAlphaAt: (transparency: number, offset?: number) => number;
}

function menuOverride(map: Map<string, string>, name: string): string | undefined {
  const value = map.get(name);
  return value === undefined ? undefined : value.trim();
}

function parseColorToken(
  raw: string,
  ctx: { primary: Rgb; primaryContainer: Rgb; error: Rgb },
): Rgb {
  if (/^#[0-9a-f]{6}$/i.test(raw)) return parseHex(raw);
  const primaryMix = raw.match(/^color-mix\(in srgb,\s*var\(--color-primary\)\s+(\d+(?:\.\d+)?)%,\s*#ffffff\)$/i);
  if (primaryMix) return mix(ctx.primary, [255, 255, 255], Number(primaryMix[1]) / 100);
  const errorMix = raw.match(/^color-mix\(in srgb,\s*var\(--color-error\)\s+(\d+(?:\.\d+)?)%,\s*#ffffff\)$/i);
  if (errorMix) return mix(ctx.error, [255, 255, 255], Number(errorMix[1]) / 100);
  if (raw === 'var(--color-primary-container)') return ctx.primaryContainer;
  if (raw === 'var(--color-primary)') return ctx.primary;
  if (raw === 'var(--color-error)') return ctx.error;
  throw new Error(`Token de menú no reconocido: ${raw}`);
}

export function menuInfo(theme: Theme, accent: Accent, tone: Tone, options: MenuOptions = {}): MenuInfo {
  const ignore = options.ignoreMenuTokens === true;
  const map = themeRoot(theme);
  const scheme: 'light' | 'dark' = theme === 'light' ? 'light' : 'dark';
  const desktop = (DESKTOP_THEMES as readonly string[]).includes(theme);
  const token = (name: string): string | undefined => (ignore ? undefined : menuOverride(map, name));

  const primary = accent === 'theme'
    ? parseHex(resolvedHex(map, '--color-primary'))
    : parseHex(scheme === 'light' ? ACCENT_PALETTES[accent]!.strong! : ACCENT_PALETTES[accent]!.bright!);
  const primaryContainer = accent === 'theme'
    ? parseHex(resolvedHex(map, '--color-primary-container'))
    : parseHex(scheme === 'light' ? ACCENT_PALETTES[accent]!.strong! : ACCENT_PALETTES[accent]!.deep!);
  const activeContainer = accent !== 'theme' && scheme === 'dark'
    ? parseHex(ACCENT_PALETTES[accent]!.deep!)
    : (map.has('--color-active-container') ? parseHex(resolvedHex(map, '--color-active-container')) : null);
  const secondaryContainer = accent === 'theme'
    ? parseHex(resolvedHex(map, '--color-secondary-container'))
    : (scheme === 'light'
      ? parseHex(ACCENT_PALETTES[accent]!.soft!)
      : (theme === 'dark' || theme === 'cristal-oscuro'
        ? parseHex(ACCENT_PALETTES[accent]!.deep!)
        : parseHex(resolvedHex(map, '--color-secondary-container'))));
  const onSurface = parseHex(resolvedHex(map, '--color-on-surface'));
  const onVariant = parseHex(resolvedHex(map, '--color-on-surface-variant'));
  const errorColor = parseHex(resolvedHex(map, '--color-error'));

  // Color base de la superficie: --theme-glass-menu-base o --window-fallback/--glass-base.
  const veilHex = desktop ? themeCss(theme).match(/--window-veil-color:\s*(#[0-9a-f]{6})/i)?.[1] : undefined;
  const veilColor: Rgb = desktop
    ? parseHex(veilHex ?? resolvedHex(map, '--window-fallback'))
    : [0, 0, 0];
  const baseToken = token('--theme-glass-menu-base');
  let base: Rgb;
  if (baseToken) {
    if (baseToken.includes('--window-veil-color')) {
      base = veilColor;
    } else {
      const name = baseToken.match(/^var\((--[a-z0-9-]+)\)$/)?.[1];
      base = parseHex(name ? resolvedHex(map, name) : baseToken);
    }
  } else {
    const fallback = map.has('--window-fallback') ? resolvedHex(map, '--window-fallback') : resolvedHex(map, '--glass-base');
    base = parseHex(fallback);
  }
  const tintO = Number.parseFloat(map.get('--window-tint-o') ?? '0%') / 100;
  if (tintO > 0) {
    const tint = (map.get('--window-tint-rgb') ?? '0 0 0').trim().split(/\s+/).map(Number) as Rgb;
    base = mix(tint, base, tintO);
  }
  const toneMixRaw = token('--theme-glass-menu-tone-mix');
  const toneMix = toneMixRaw ? Number.parseFloat(toneMixRaw) / 100 : CSS.toneMix;
  const accentMixRaw = token('--theme-glass-menu-accent-mix');
  const accentMix = accentMixRaw ? Number.parseFloat(accentMixRaw) / 100 : CSS.accentMix;
  const toneColor = TONE_COLORS[tone];
  if (toneColor) base = mix(toneColor, base, toneMix);

  let bubbleOut = map.has('--theme-glass-bubble-out-c') ? resolvedHex(map, '--theme-glass-bubble-out-c') : null;
  if (accent !== 'theme' && scheme === 'dark') bubbleOut = ACCENT_PALETTES[accent]!.deep!;
  const accentColor = bubbleOut ? parseHex(bubbleOut) : secondaryContainer;
  const surface = mix(accentColor, base, accentMix);

  // Colores de texto e iconos del menú.
  const text = parseColorToken(token('--theme-glass-menu-text') ?? resolvedHex(map, '--color-on-surface'), { primary, primaryContainer, error: errorColor });
  const mutedDefault = desktop && scheme === 'dark'
    ? mix(onVariant, [255, 255, 255], CSS.mutedMix)
    : onVariant;
  const mutedRaw = token('--theme-glass-menu-muted');
  const muted = mutedRaw ? parseColorToken(mutedRaw, { primary, primaryContainer, error: errorColor }) : mutedDefault;
  const primaryRaw = token('--theme-glass-menu-primary');
  const primaryDefault = desktop && scheme === 'dark' ? mix(primary, [255, 255, 255], CSS.primaryMix) : primary;
  const primaryIcon = primaryRaw ? parseColorToken(primaryRaw, { primary, primaryContainer, error: errorColor }) : primaryDefault;

  let errorDefault: Rgb;
  if (scheme === 'light') errorDefault = CSS.lightError;
  else if (desktop) errorDefault = mix(errorColor, [255, 255, 255], CSS.errorMix);
  else errorDefault = errorColor;
  const errorRaw = token('--theme-glass-menu-error');
  const error = errorRaw ? parseColorToken(errorRaw, { primary, primaryContainer, error: errorColor }) : errorDefault;
  const errorIconRaw = token('--theme-glass-menu-error-icon');
  const errorIconDefault = desktop && scheme === 'dark'
    ? mix(errorColor, [255, 255, 255], CSS.errorIconMix)
    : error;
  const errorIcon = errorIconRaw ? parseColorToken(errorIconRaw, { primary, primaryContainer, error: errorColor }) : errorIconDefault;

  // Resaltado: color activo/acento + una parte del primario, en translúcido.
  const activeRaw = token('--theme-glass-menu-active');
  const active = activeRaw
    ? parseColorToken(activeRaw, { primary, primaryContainer, error: errorColor })
    : (activeContainer ?? secondaryContainer);
  const focusMixRaw = token('--theme-glass-menu-focus-mix');
  const focusMix = focusMixRaw ? Number.parseFloat(focusMixRaw) / 100 : CSS.focusMix;
  const focusColor = scheme === 'light'
    ? mix(primary, secondaryContainer, CSS.lightFocusPrimary)
    : mix(primary, active, focusMix);
  const focusO = token('--theme-glass-menu-focus-o');
  const focusAlpha = focusO ? Number.parseFloat(focusO) / 100 : CSS.focusO;
  const dangerRaw = token('--theme-glass-menu-danger-focus-bg');
  const danger = dangerRaw ? parseColorToken(dangerRaw, { primary, primaryContainer, error: errorColor })
    : (scheme === 'light' ? CSS.lightDanger : CSS.darkDanger);

  // Opacidad viva.
  const pctToken = (name: string): number | undefined => {
    const raw = token(name);
    if (raw === undefined) return undefined;
    const match = raw.match(/^(-?[\d.]+)%$/);
    if (!match) throw new Error(`Porcentaje no válido en ${name}: ${raw}`);
    return Number(match[1]) / 100;
  };
  const o60 = pctToken('--theme-glass-menu-o') ?? CSS.o60;
  const o0 = pctToken('--theme-glass-menu-dense-o') ?? Math.min(1, o60 + CSS.denseAdd);
  const endO = pctToken('--theme-glass-menu-end-o') ?? CSS.endO;
  const liftO = pctToken('--theme-glass-menu-lift-o') ?? 0;
  const staticRaw = pctToken('--theme-glass-menu-static-o');
  const prismRaw = desktop ? undefined : pctToken('--theme-glass-menu-o');
  const staticO = staticRaw ?? prismRaw ?? CSS.staticO;
  const dialogRaw = ignore ? undefined : menuOverride(map, '--theme-glass-dialog-o');
  const dialogMin = dialogRaw ? Number.parseFloat(dialogRaw) / 100 : CSS.dialogO;

  // Velo propio del menú (Cristal puro: negro ~ dense + blanco 14 % encima).
  const veilRaw = token('--theme-glass-menu-veil');
  let veilBlack = 0;
  let veilWhite = 0;
  if (veilRaw) {
    const match = veilRaw.match(/^color-mix\(in srgb,\s*#000000 calc\(var\(--desktop-dense\) \* ([\d.]+)%\),\s*rgb\(255 255 255 \/ ([\d.]+)%\)\)$/);
    if (!match) throw new Error(`Velo de menú no reconocido: ${veilRaw}`);
    veilBlack = Number(match[1]) / 100;
    veilWhite = Number(match[2]) / 100;
  }
  const veil = desktop && veilRaw !== undefined;
  const brightnessRaw = token('--theme-glass-menu-brightness');
  const brightness = brightnessRaw === undefined ? CSS.brightness : Number(brightnessRaw);
  if (!Number.isFinite(brightness)) throw new Error(`Brillo de menú no válido: ${brightnessRaw}`);
  const windowVeil = Number.parseFloat(map.get('--theme-window-veil-o') ?? '82%') / 100;

  const alphaAt = (transparency: number, offset = 0): number => {
    if (!desktop) return staticO;
    const effective = clamp01(transparency + offset * clamp01((1 - transparency) / 0.4));
    const dense = clamp01((0.6 - effective) / 0.6);
    const fade = clamp01((1 - effective) / 0.4);
    const lift = offset > 0 ? fade * (1 - dense) * liftO : 0;
    const panel = endO + fade * (o60 - endO) + dense * (o0 - o60) + lift;
    return clamp01(Math.min(1, Math.max(0, panel)));
  };
  const dialogAlphaAt = (transparency: number, offset = 0): number =>
    Math.max(alphaAt(transparency, offset), dialogMin);

  return {
    theme, accent, tone, scheme, desktop, surface, text, muted, primaryIcon, error, errorIcon,
    focusColor, focusAlpha, danger, o60, o0, endO, staticO, dialogMin,
    veil, veilBlack, veilWhite, brightness, veilColor, windowVeil, alphaAt, dialogAlphaAt,
  };
}
