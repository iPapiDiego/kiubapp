/**
 * Renderizado de menús y diálogos para las pruebas: compone la superficie, el
 * velo y el filtro (saturate → brightness → contrast) sobre blanco/negro web,
 * fotos o escritorio con el velo de la ventana, siguiendo la fórmula de
 * src/styles/glass-menu.css.
 */
import {
  CSS, DESKTOP_THEMES, clamp01, menuInfo, menuThemeBrightness, mix, over, parseHex, themeRoot,
  type Accent, type MenuInfo, type MenuOptions, type Rgb, type Style, type Theme, type Tone, type Where,
} from './menu-glass-tokens';

export interface RenderResult {
  info: MenuInfo;
  normal: Rgb;
  focus: Rgb;
  danger: Rgb;
  alpha: number;
  dialog: Rgb;
}

export interface BackdropRenderResult {
  info: MenuInfo;
  menu: Rgb;
  focus: Rgb;
  alpha: number;
}

const clampChannel = (value: number): number => Math.max(0, Math.min(255, value));

function themeSaturation(theme: Theme): number {
  const raw = themeRoot(theme).get('--theme-glass-saturation');
  if (!raw) return 100;
  const match = raw.match(/^([\d.]+)%$/);
  return match ? Number(match[1]) : 100;
}

/**
 * Aplica al color de detrás el mismo filtro que el backdrop-filter del menú:
 * saturate (el de la ventana multiplicado por `saturationMul` en escritorio),
 * después brightness y por último contrast.
 */
export function filterColor(
  rgb: Rgb,
  theme: Theme,
  styleName: Style = 'translucent',
  brightness = menuThemeBrightness(theme),
): Rgb {
  const desktop = (DESKTOP_THEMES as readonly string[]).includes(theme);
  const windowSaturation = desktop && styleName === 'arctic' ? 160 : themeSaturation(theme);
  const saturation = desktop ? windowSaturation * CSS.saturationMul : windowSaturation;
  const s = saturation / 100;
  const matrix: [number, number, number][] = [
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s],
  ];
  const saturated = matrix.map((row) =>
    clampChannel(row[0]! * rgb[0]! + row[1]! * rgb[1]! + row[2]! * rgb[2]!));
  return saturated.map((channel) => {
    const bright = clampChannel(channel * brightness) / 255;
    const contrasted = ((bright - 0.5) * CSS.contrast + 0.5) * 255;
    return clampChannel(contrasted);
  }) as Rgb;
}

/** Pinta relleno (negro/base) y, si existe, el velo blanco encima con su mezcla por dense. */
export function paintMenu(info: MenuInfo, alpha: number, dense: number, backdrop: Rgb): Rgb {
  const baseOver = over(info.surface, alpha, backdrop);
  if (!info.veil) return baseOver;
  const blackWeight = info.veilBlack * dense;
  const whiteWeight = 1 - blackWeight;
  const veilAlpha = blackWeight + info.veilWhite * whiteWeight;
  const veilPremul = info.veilWhite * whiteWeight * 255;
  return baseOver.map((channel) => veilPremul + (1 - veilAlpha) * channel) as Rgb;
}

/** Burbuja cp-15 de Cristal puro: negro cp-dense + blanco 15 % encima (sin filtro). */
export function paintCpBubble(dense: number, backdrop: Rgb): Rgb {
  const blackWeight = CSS.cpDense * dense;
  const whiteWeight = 1 - blackWeight;
  const alpha = blackWeight + CSS.cpBubbleWhite * whiteWeight;
  const premul = CSS.cpBubbleWhite * whiteWeight * 255;
  return backdrop.map((channel) => premul + (1 - alpha) * channel) as Rgb;
}

/**
 * Renderiza un menú sobre un fondo cualquiera (foto, escritorio con velo…).
 * `applyFilter` indica si ese fondo pasa por el backdrop-filter (contenido web
 * siempre; escritorio según el motor).
 */
export function renderMenuOnBackdrop(
  theme: Theme,
  accent: Accent,
  tone: Tone,
  transparency: number,
  offset: number,
  styleName: Style,
  backdrop: Rgb,
  applyFilter: boolean,
  options: MenuOptions = {},
  mode: 'menu' | 'dialog' = 'menu',
): BackdropRenderResult {
  const info = menuInfo(theme, accent, tone, options);
  const effective = clamp01(transparency + offset * clamp01((1 - transparency) / 0.4));
  const dense = info.desktop ? clamp01((0.6 - effective) / 0.6) : 0;
  const alpha = mode === 'dialog' ? info.dialogAlphaAt(transparency, offset) : info.alphaAt(transparency, offset);
  const behind = applyFilter ? filterColor(backdrop, theme, styleName, info.brightness) : backdrop;
  const menu = paintMenu(info, alpha, dense, behind);
  const focus = over(info.focusColor, info.focusAlpha, menu);
  return { info, menu, focus, alpha };
}

/** Renderiza el menú (relleno + velo) sobre blanco/negro web o escritorio. */
export function renderMenu(
  theme: Theme,
  accent: Accent,
  tone: Tone,
  transparency: number,
  offset: number,
  where: Where,
  options: MenuOptions = {},
  mode: 'menu' | 'dialog' = 'menu',
): RenderResult | null {
  const info = menuInfo(theme, accent, tone, options);
  if (!info.desktop && (where === 'deskWhite' || where === 'deskBlack')) return null;
  const alphaOf = (value: number): number => (mode === 'dialog' ? info.dialogAlphaAt(value, offset) : info.alphaAt(value, offset));

  if (!info.desktop) {
    const backdrop = filterColor(where === 'webWhite' ? [255, 255, 255] : [0, 0, 0], theme, 'translucent', info.brightness);
    const paint = (alpha: number) => over(info.surface, alpha, backdrop);
    const normal = paint(alphaOf(transparency));
    const dialog = paint(info.dialogAlphaAt(transparency, offset));
    const focus = over(info.focusColor, info.focusAlpha, normal);
    return { info, normal, focus, danger: info.danger, alpha: alphaOf(transparency), dialog };
  }

  const effective = clamp01(transparency + offset * clamp01((1 - transparency) / 0.4));
  const dense = clamp01((0.6 - effective) / 0.6);
  const fade = clamp01((1 - effective) / 0.4);
  const windowAlpha = info.windowVeil * fade + (1 - info.windowVeil) * dense;
  let backdrop: Rgb;
  if (where === 'webWhite') backdrop = filterColor([255, 255, 255], theme, 'translucent', info.brightness);
  else if (where === 'webBlack') backdrop = filterColor([0, 0, 0], theme, 'translucent', info.brightness);
  else {
    const desktopColor: Rgb = where === 'deskWhite' ? [255, 255, 255] : [0, 0, 0];
    backdrop = mix(info.veilColor, desktopColor, windowAlpha);
  }
  const alpha = alphaOf(transparency);
  const normal = paintMenu(info, alpha, dense, backdrop);
  const dialog = paintMenu(info, info.dialogAlphaAt(transparency, offset), dense, backdrop);
  const focus = over(info.focusColor, info.focusAlpha, normal);
  return { info, normal, focus, danger: info.danger, alpha, dialog };
}

/** Menú sobre blanco o negro puros "directos" (sin velo de ventana), como el modelo clásico de contraste. */
export function directBackdrop(theme: Theme, accent: Accent, tone: Tone, backdrop: Rgb, options: MenuOptions = {}): { info: MenuInfo; normal: Rgb; focus: Rgb } {
  const info = menuInfo(theme, accent, tone, options);
  const alpha = info.alphaAt(0.6, 0);
  const normal = paintMenu(info, alpha, 0, backdrop);
  const focus = over(info.focusColor, info.focusAlpha, normal);
  return { info, normal, focus };
}

export { parseHex };
