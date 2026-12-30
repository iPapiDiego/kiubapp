/**
 * Menús y diálogos: una sola fórmula de fondo (styles/glass-menu.css) derivada
 * del tema, el tinte, el tono y el acento. La opacidad decrece siempre al subir
 * la Transparencia en todos los temas y estilos; el contraste AA se calcula en
 * 0/30/60/80/100 sobre contenido web blanco/negro (con el filtro) y en 0/30/60
 * sobre escritorio blanco/negro con su velo. A más de 60, el escritorio blanco
 * solo exige igualar o superar el contraste del texto de la lista de chats.
 */
import { describe, expect, test } from 'bun:test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  ACCENTS, CSS, DESKTOP_THEMES, LEVELS, ROOT, STYLES, THEMES, TONES, WHERES,
  clamp01, contrast, directBackdrop, filterColor, luminance, menuInfo, mix, paintCpBubble, parseHex, readRepo,
  renderMenu, renderMenuOnBackdrop, resolvedHex, stripComments, themeCss, themeRoot,
  type Accent, type MenuInfo, type Rgb, type Theme, type Tone,
} from '../fixtures/menu-glass-model';

const MENU_FILE = 'src/styles/glass-menu.css';
const menuSource = stripComments(readRepo(MENU_FILE));
const AA_TEXT = 4.5;
const AA_ICON = 3;

function assertAAAt(info: MenuInfo, normal: Rgb, focus: Rgb, label: string): void {
  for (const [name, color] of [['texto', info.text], ['secundario', info.muted], ['Eliminar', info.error]] as const) {
    expect(contrast(color, normal), `${label}: ${name}`).toBeGreaterThanOrEqual(AA_TEXT);
    expect(contrast(color, focus), `${label}: ${name} en resaltado`).toBeGreaterThanOrEqual(AA_TEXT);
  }
  expect(contrast(info.primaryIcon, normal), `${label}: icono primary`).toBeGreaterThanOrEqual(AA_ICON);
  expect(contrast(info.primaryIcon, focus), `${label}: icono primary en resaltado`).toBeGreaterThanOrEqual(AA_ICON);
  expect(contrast(info.errorIcon, normal), `${label}: icono Eliminar`).toBeGreaterThanOrEqual(AA_ICON);
  expect(contrast(info.errorIcon, focus), `${label}: icono Eliminar en resaltado`).toBeGreaterThanOrEqual(AA_ICON);
  expect(contrast(info.error, info.danger), `${label}: Eliminar en su resaltado`).toBeGreaterThanOrEqual(AA_TEXT);
  expect(contrast(info.errorIcon, info.danger), `${label}: icono Eliminar en su resaltado`).toBeGreaterThanOrEqual(AA_ICON);
}

function assertAA(result: NonNullable<ReturnType<typeof renderMenu>>, label: string): void {
  assertAAAt(result.info, result.normal, result.focus, label);
}

describe('fórmula única de menús y diálogos', () => {
  test('glass-menu.css concentra la fórmula y ninguna otra hoja declara fondos de menú o diálogo', () => {
    for (const token of [
      '--glass-menu-theme: var(--theme-glass-menu-base, var(--window-fallback, var(--glass-base)));',
      '--glass-menu-tint-o: var(--window-tint-o, 0%);',
      'var(--glass-tone, var(--glass-menu-tinted))',
      '--glass-menu-accent: var(--theme-glass-bubble-out-c, var(--color-secondary-container));',
      'var(--glass-menu-surface) var(--glass-menu-alpha, var(--glass-menu-opacity, 96%))',
      '--glass-menu-filter: blur(var(--glass-menu-blur)) saturate(var(--glass-menu-saturation))',
      'brightness(var(--theme-glass-menu-brightness, 0.42)) contrast(var(--theme-glass-menu-contrast, 1))',
      '--glass-menu-saturation: calc(var(--desktop-saturation, var(--theme-glass-saturation, 100%)) * 2.2);',
      '--glass-menu-veil: var(--theme-glass-menu-veil, var(--cp-10, transparent));',
      '-webkit-backdrop-filter: var(--glass-menu-filter) !important;',
      'backdrop-filter: var(--glass-menu-filter) !important;',
      'background-image: var(--glass-menu-layers, none) !important;',
      '--glass-menu-focus-color:',
      '--glass-menu-focus-bg:',
      '--glass-menu-error-icon:',
      '--glass-menu-danger-focus-bg:',
      '--theme-glass-dialog-o',
      "[role='menuitem'].text-error:focus",
      "[role='menuitem']:focus",
      '#lock-screen > .glass-float',
      'html.platform-linux',
      'prefers-reduced-transparency: reduce',
      'prefers-contrast: more',
      "html[data-window-backdrop='desktop'][data-specular='off']",
      "html[data-window-backdrop='desktop'][data-glass-extreme='on']",
      '--glass-menu-end-o',
      'var(--desktop-dense)',
      'var(--desktop-fade)',
      'var(--desktop-blur',
      'var(--desktop-saturation',
    ]) {
      expect(menuSource, token).toContain(token);
    }
    expect(CSS.saturationMul).toBeCloseTo(2.2, 5);
    expect(CSS.cpWhite).toBeCloseTo(0.14, 5);
    expect(CSS.cpBubbleWhite).toBeCloseTo(0.15, 5);
    expect(menuSource).not.toContain('--glass-menu-aa-o');
    expect(menuSource).not.toContain('--glass-menu-floor');
    expect(menuSource).not.toContain('backdrop-filter: none');
    expect(menuSource.match(/--glass-menu-filter: none;/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    for (const selector of ['html.platform-linux', 'prefers-reduced-transparency: reduce', 'prefers-contrast: more']) {
      const start = menuSource.indexOf(selector);
      expect(start, selector).toBeGreaterThanOrEqual(0);
      expect(menuSource.slice(start, start + 600), selector).toContain('--glass-menu-filter: none;');
    }

    const files: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
        const rel = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(rel);
        else if (entry.name.endsWith('.css')) files.push(rel);
      }
    };
    walk('src/styles');
    const splitTopLevel = (selector: string): string[] => {
      const parts: string[] = [];
      let depth = 0;
      let start = 0;
      for (let index = 0; index < selector.length; index += 1) {
        const char = selector[index]!;
        if (char === '(' || char === '[') depth += 1;
        else if (char === ')' || char === ']') depth -= 1;
        else if (char === ',' && depth === 0) {
          parts.push(selector.slice(start, index));
          start = index + 1;
        }
      }
      parts.push(selector.slice(start));
      return parts.map((part) => part.trim()).filter(Boolean);
    };
    const subjectOf = (selector: string): string => {
      let depth = 0;
      let start = 0;
      for (let index = 0; index < selector.length; index += 1) {
        const char = selector[index]!;
        if (char === '(' || char === '[') depth += 1;
        else if (char === ')' || char === ']') depth -= 1;
        else if (depth === 0 && /[\s>+~]/.test(char)) start = index + 1;
      }
      return selector.slice(start).trim();
    };
    const isMenuSubject = (compound: string): boolean => {
      let clean = compound;
      for (let guard = 0; guard < 4; guard += 1) {
        clean = clean.replace(/:(?:not|is|where|has)\([^()]*\)/g, ' ');
      }
      if (/\.glass-menu(?![\w-])/.test(clean)) return true;
      if (/dialog\.glass-float(?![\w-])/.test(clean)) return true;
      if (/\.glass-float(?![\w-])/.test(clean) && /(?:^|\.)fixed(?![\w-])/.test(clean)) return true;
      return false;
    };
    const targetsMenuSurface = (selector: string): boolean => {
      for (const complex of splitTopLevel(selector)) {
        const subject = subjectOf(complex);
        if (isMenuSubject(subject)) return true;
        if (/^:(?:is|where)\(/.test(subject)) {
          const inner = subject.slice(subject.indexOf('(') + 1, subject.lastIndexOf(')'));
          if (splitTopLevel(inner).some((item) => isMenuSubject(subjectOf(item)))) return true;
        }
        if (/#lock-screen\s*>\s*\.glass-float(?![\w-])/.test(complex)) return true;
      }
      return false;
    };
    const offenders: string[] = [];
    for (const file of files) {
      const css = stripComments(readRepo(file));
      if (file !== MENU_FILE && /--theme-glass-menu-c\s*:/.test(css)) {
        offenders.push(`${file}: declara --theme-glass-menu-c`);
      }
      for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const selector = match[1]!.replace(/\s+/g, ' ').trim();
        const body = match[2]!;
        if (file === MENU_FILE) continue;
        if (!/(?:^|;)\s*background(?:-color|-image)?\s*:/.test(body)) continue;
        if (targetsMenuSurface(selector)) offenders.push(`${file}: ${selector}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test('la opacidad es decreciente con pasos de 5 en todos los temas y estilos', () => {
    for (const theme of THEMES as readonly Theme[]) {
      for (const style of STYLES) {
        const info = menuInfo(theme, 'theme', 'neutral');
        let previous = info.alphaAt(0, style.offset);
        for (let step = 5; step <= 100; step += 5) {
          const current = info.alphaAt(step / 100, style.offset);
          expect(current, `${theme}/${style.name} en ${step} %`).toBeLessThanOrEqual(previous + 1e-9);
          previous = current;
        }
      }
    }
  });

  test('valores de opacidad por tema y estilo de ventana', () => {
    const expected: Record<string, [number, number, number]> = {
      'cristal-puro': [0.95, 0.28, 0.15],
      macos: [0.9, 0.5, 0.35],
      'cristal-oscuro': [0.9, 0.5, 0.35],
      'grafito-oscuro': [1, 0.9, 0],
      oled: [1, 0.9, 0],
    };
    for (const theme of DESKTOP_THEMES) {
      const info = menuInfo(theme, 'theme', 'neutral');
      const at0 = info.alphaAt(0, 0);
      const at60 = info.alphaAt(0.6, 0);
      const at100 = info.alphaAt(1, 0);
      expect(at0, `${theme} 0`).toBeCloseTo(expected[theme]![0], 2);
      expect(at60, `${theme} 60`).toBeCloseTo(expected[theme]![1], 2);
      expect(at100, `${theme} 100`).toBeCloseTo(expected[theme]![2], 2);
      expect(at0).toBeGreaterThan(at60);
      expect(at60).toBeGreaterThan(at100);
      // Continua y sin subidas en todo el recorrido.
      let previous = at0;
      for (let step = 1; step <= 100; step += 1) {
        const current = info.alphaAt(step / 100, 0);
        expect(Math.abs(current - previous), `${theme} paso ${step}`).toBeLessThanOrEqual(0.05);
        expect(current).toBeLessThanOrEqual(previous + 1e-9);
        previous = current;
      }
      // El estilo de ventana (satin/translucent/arctic) mueve la opacidad y el filtro.
      const alphas = STYLES.map((style) => info.alphaAt(0.6, style.offset));
      expect(new Set(alphas.map((value) => value.toFixed(4))).size, `${theme} estilos`).toBeGreaterThan(1);
    }
    // Cristal puro: 60 % alrededor de 28 %; Ártico recupera relleno para seguir
    // legible sobre escritorio blanco y no rompe la monotonía.
    const crisp = menuInfo('cristal-puro', 'theme', 'neutral');
    expect(crisp.alphaAt(0.6, 0.12)).toBeGreaterThan(crisp.alphaAt(0.6, 0));
    expect(crisp.alphaAt(0.6, 0)).toBeCloseTo(0.28, 2);
    expect(crisp.alphaAt(1, 0)).toBeCloseTo(0.15, 2);
    expect(crisp.veilBlack).toBeCloseTo(0.75, 5);
    expect(crisp.veilWhite).toBeCloseTo(0.14, 5);
    for (const theme of ['light', 'dark'] as const) {
      expect(menuInfo(theme, 'theme', 'neutral').alphaAt(0.6, 0)).toBeCloseTo(0.96, 5);
    }
    expect(CSS.extremes.menuUsesDense && CSS.extremes.menuUsesFade, 'opacidad ligada a dense/fade').toBe(true);
    expect(CSS.blurs.menuUsesDesktop && CSS.blurs.menuUsesSaturation, 'filtro ligado a la ventana').toBe(true);
    expect(CSS.blurs.satin, 'satin cambia el blur').toBeGreaterThan(CSS.blurs.base);
    expect(CSS.extremes.menuUsesSpecular && CSS.extremes.menuUsesExtreme).toBe(true);
    // Diálogos: más opacos o iguales que el menú, con el suelo del tema.
    for (const theme of THEMES as readonly Theme[]) {
      const info = menuInfo(theme, 'theme', 'neutral');
      for (const level of [0, 0.3, 0.6, 0.8, 1]) {
        expect(info.dialogAlphaAt(level, 0), `${theme} diálogo ${level}`).toBeGreaterThanOrEqual(info.alphaAt(level, 0));
        expect(info.dialogAlphaAt(level, 0), `${theme} diálogo ${level}`).toBeLessThanOrEqual(1);
      }
      if ((DESKTOP_THEMES as readonly string[]).includes(theme)) {
        expect(info.dialogAlphaAt(0.6, 0), `${theme} diálogo mínimo`).toBeGreaterThanOrEqual(info.dialogMin);
      }
    }
    expect(menuSource).toMatch(/#lock-screen > \.glass-float\s*\{\s*--glass-menu-alpha: 96%;\s*\}/);
    const desktop = readRepo('src/styles/desktop-glass.css');
    expect(desktop).toContain("html[data-window-backdrop='desktop'] #lock-screen {\n  background-color: var(--window-fallback, #0f1510);\n}");
  });

  test('AA en contenido web (0-100): blanco, negro, foto blanca y foto amarilla saturada detrás (con el filtro pintado)', () => {
    const backgrounds: [string, Rgb][] = [
      ['blanco', [255, 255, 255]],
      ['negro', [0, 0, 0]],
      ['amarillo (255,221,0)', [255, 221, 0]],
      ['amarillo saturado (255,255,0)', [255, 255, 0]],
    ];
    for (const theme of THEMES as readonly Theme[]) {
      for (const accent of ACCENTS as readonly Accent[]) {
        for (const tone of TONES as readonly Tone[]) {
          for (const level of LEVELS) {
            for (const style of STYLES) {
              if ((level === 0 || level === 1) && style.name !== 'translucent') continue;
              for (const [bgName, background] of backgrounds) {
                const result = renderMenuOnBackdrop(theme, accent, tone, level, style.offset, style.name, background, true);
                assertAAAt(result.info, result.menu, result.focus, `${theme}/${accent}/${tone}/t${level}/${style.name}/${bgName}`);
              }
            }
          }
        }
      }
    }
  });

  test('AA en escritorio con velo (0, 30, 60): con el filtro de backdrop en los tres estilos y sin filtro (WKWebView) en 0 y 30', () => {
    for (const theme of DESKTOP_THEMES as readonly Theme[]) {
      for (const accent of ACCENTS as readonly Accent[]) {
        for (const tone of TONES as readonly Tone[]) {
          for (const level of [0, 0.3, 0.6]) {
            for (const style of STYLES) {
              for (const [whereName, desktopColor] of [['blanco', [255, 255, 255]], ['negro', [0, 0, 0]]] as const) {
                const info = menuInfo(theme, accent, tone);
                const effective = clamp01(level + style.offset * clamp01((1 - level) / 0.4));
                const dense = clamp01((0.6 - effective) / 0.6);
                const fade = clamp01((1 - effective) / 0.4);
                const windowAlpha = info.windowVeil * fade + (1 - info.windowVeil) * dense;
                const backdrop = mix(info.veilColor, desktopColor as Rgb, windowAlpha);
                // Caso Chrome/Chromium: el escritorio también pasa por el backdrop-filter.
                const filtered = renderMenuOnBackdrop(theme, accent, tone, level, style.offset, style.name, backdrop, true);
                assertAAAt(filtered.info, filtered.menu, filtered.focus, `${theme}/${accent}/${tone}/t${level}/${style.name}/escritorio-${whereName}-filtrado`);
                // Caso WKWebView sin filtrar el escritorio: AA completo hasta 30 %.
                if (level <= 0.3) {
                  const unfiltered = renderMenuOnBackdrop(theme, accent, tone, level, style.offset, style.name, backdrop, false);
                  assertAAAt(unfiltered.info, unfiltered.menu, unfiltered.focus, `${theme}/${accent}/${tone}/t${level}/${style.name}/escritorio-${whereName}-sin-filtro`);
                }
              }
            }
          }
        }
      }
    }
  });

  test('escritorio blanco por encima de 60: el menú iguala o supera el contraste de la lista de chats', () => {
    for (const theme of DESKTOP_THEMES) {
      const onSurface = parseHex(resolvedHex(themeRoot(theme), '--color-on-surface'));
      for (const accent of ACCENTS as readonly Accent[]) {
        for (const tone of TONES as readonly Tone[]) {
          for (const level of [0.8, 1]) {
            for (const style of STYLES) {
              if (level === 1 && style.name !== 'translucent') continue;
              const result = renderMenu(theme, accent, tone, level, style.offset, 'deskWhite');
              if (!result) continue;
              // Velo de ventana sobre blanco a esa transparencia y estilo.
              const info = menuInfo(theme, accent, tone);
              const effective = Math.max(0, Math.min(1, level + style.offset * Math.max(0, Math.min(1, (1 - level) / 0.4))));
              const dense = Math.max(0, Math.min(1, (0.6 - effective) / 0.6));
              const fade = Math.max(0, Math.min(1, (1 - effective) / 0.4));
              const w = info.windowVeil * fade + (1 - info.windowVeil) * dense;
              const windowBg: Rgb = mix(info.veilColor, [255, 255, 255], w);
              // Panel de la lista: Cristal puro lleva cp-05 (blanco 5 %); el resto es transparente.
              let listBg = windowBg;
              if (theme === 'cristal-puro') {
                const darkW = CSS.cpDense * dense;
                const whiteW = 1 - darkW;
                const vA = darkW + 0.05 * whiteW;
                const prem = 0.05 * whiteW * 255;
                listBg = windowBg.map((channel) => prem + (1 - vA) * channel) as Rgb;
              }
              const listContrast = contrast(onSurface, listBg);
              expect(contrast(info.text, result.normal), `${theme}/${accent}/${tone}/t${level}/${style.name}`)
                .toBeGreaterThanOrEqual(listContrast - 1e-9);
            }
          }
        }
      }
    }
  });

  test('resaltado y Eliminar visibles sobre blanco y negro puros directos (t = 60)', () => {
    for (const theme of THEMES as readonly Theme[]) {
      for (const accent of ACCENTS as readonly Accent[]) {
        for (const tone of TONES as readonly Tone[]) {
          for (const backdrop of [[255, 255, 255], [0, 0, 0]] as [number, number, number][]) {
            const direct = directBackdrop(theme, accent, tone, backdrop);
            const label = `${theme}/${accent}/${tone} sobre ${backdrop[0] ? 'blanco' : 'negro'}`;
            expect(contrast(direct.focus, direct.normal), `${label}: resaltado visible`).toBeGreaterThanOrEqual(1.3);
            expect(contrast(direct.info.danger, direct.normal), `${label}: resaltado de Eliminar visible`).toBeGreaterThanOrEqual(1.3);
            expect(contrast(direct.info.error, direct.info.danger), `${label}: Eliminar en su resaltado`).toBeGreaterThanOrEqual(4.5);
            expect(contrast(direct.info.errorIcon, direct.info.danger), `${label}: icono Eliminar en su resaltado`).toBeGreaterThanOrEqual(3);
          }
        }
      }
    }
  });

  test('Cristal puro: a 60 y 100 el menú pintado con filtro, velo blanco 14 % y su fondo cumple color, matiz y claridad', () => {
    const wallpaper: Rgb = [10, 19, 64];
    // Filtro real de la captura (Chromium): ventana con velo → filtro (saturate 220 % → brightness 0.42) → relleno → velo blanco.
    // El caso sin filtro representa WKWebView cuando el escritorio no pasa por el backdrop-filter.
    const accentSource = stripComments(readRepo('src/styles/accent.css'));
    const toneHex = (tone: Tone): Rgb | null => {
      if (tone === 'neutral') return null;
      const match = accentSource.match(new RegExp(`html\\[data-glass-tone='${tone}'\\] \\{ --glass-tone: (#[0-9a-f]{6}); \\}`));
      if (!match) throw new Error(`Falta el tono ${tone}`);
      return parseHex(match[1]!);
    };
    const painted: { level: number; offset: number; applyFilter: boolean; accent: Accent; tone: Tone; menu: Rgb; bubble: Rgb }[] = [];
    for (const applyFilter of [true, false]) {
      for (const level of [0.6, 1]) {
        for (const accent of ACCENTS as readonly Accent[]) {
          for (const tone of TONES as readonly Tone[]) {
            if (tone !== 'neutral') continue;
            const info = menuInfo('cristal-puro', accent, tone);
            const effective = clamp01(level);
            const dense = clamp01((0.6 - effective) / 0.6);
            const fade = clamp01((1 - effective) / 0.4);
            const windowAlpha = info.windowVeil * fade + (1 - info.windowVeil) * dense;
            let backdrop = mix(info.veilColor, wallpaper, windowAlpha);
            const toneColor = toneHex(tone);
            if (toneColor) backdrop = mix(toneColor, backdrop, 0.12);
            const result = renderMenuOnBackdrop('cristal-puro', accent, tone, level, 0, 'translucent', backdrop, applyFilter);
            const bubble = paintCpBubble(dense, backdrop);
            const label = `${applyFilter ? 'filtrado' : 'sin filtro'}/${accent}/${tone}/t${level}`;
            for (let channel = 0; channel < 3; channel += 1) {
              expect(Math.abs(result.menu[channel]! - bubble[channel]!), `${label} canal ${channel}: menú ${result.menu.map((v) => v.toFixed(1))} vs burbuja ${bubble.map((v) => v.toFixed(1))}`).toBeLessThanOrEqual(25);
            }
            const blueMinusRed = result.menu[2]! - result.menu[0]!;
            expect(blueMinusRed, `${label} matiz azul (azul - rojo)`).toBeGreaterThanOrEqual(level === 1 ? 25 : 15);
            painted.push({ level, offset: 0, applyFilter, accent, tone, menu: result.menu, bubble });
          }
        }
      }
      // El menú a 100 es más claro que a 60 en los dos casos de filtrado.
      const at60 = painted.find((entry) => entry.applyFilter === applyFilter && entry.level === 0.6)!;
      const at100 = painted.find((entry) => entry.applyFilter === applyFilter && entry.level === 1)!;
      expect(luminance(at100.menu), `${applyFilter ? 'filtrado' : 'sin filtro'}: 100 más claro que 60`).toBeGreaterThan(luminance(at60.menu));
      expect(at100.menu[2]! + at100.menu[1]! + at100.menu[0]!, '100 más claro que 60 en suma').toBeGreaterThan(at60.menu[2]! + at60.menu[1]! + at60.menu[0]!);
    }
    // Los tonos de color tiñen el fondo: el menú sigue siendo azulado (azul > rojo) en todos.
    for (const tone of TONES as readonly Tone[]) {
      for (const applyFilter of [true, false]) {
        for (const level of [0.6, 1]) {
          const info = menuInfo('cristal-puro', 'theme', tone);
          const effective = clamp01(level);
          const dense = clamp01((0.6 - effective) / 0.6);
          const fade = clamp01((1 - effective) / 0.4);
          const windowAlpha = info.windowVeil * fade + (1 - info.windowVeil) * dense;
          let backdrop = mix(info.veilColor, wallpaper, windowAlpha);
          const toneColor = toneHex(tone);
          if (toneColor) backdrop = mix(toneColor, backdrop, 0.12);
          const result = renderMenuOnBackdrop('cristal-puro', 'theme', tone, level, 0, 'translucent', backdrop, applyFilter);
          expect(result.menu[2], `tono ${tone}/t${level}/${applyFilter ? 'filtrado' : 'sin filtro'} azul sobre rojo`).toBeGreaterThan(result.menu[0]!);
        }
      }
    }
    // El filtro real pinta el fondo tal como se ve en la captura: con la receta
    // anterior (brightness 0.38 sin saturar y velo cp-10) el menú quedaba en
    // ~(28,30,42), lejos de la burbuja (~46,61,95), y esta prueba habría fallado.
    expect(CSS.saturationMul, 'saturate 220 % antes de brightness').toBeCloseTo(2.2, 5);
    expect(filterColor(wallpaper, 'cristal-puro')[2], 'el azul se aviva antes de bajar luz').toBeGreaterThan(45);
    expect(filterColor([255, 255, 255], 'cristal-puro')[0], 'blanco filtrado').toBeCloseTo(107.1, 0);
    const neutral100 = painted.find((entry) => entry.applyFilter && entry.accent === 'theme' && entry.tone === 'neutral' && entry.level === 1)!;
    [35.7, 41.0, 71.4].forEach((expected, channel) => {
      expect(neutral100.menu[channel], `Cristal puro t100 filtrado canal ${channel}`).toBeCloseTo(expected, 0);
    });
  });
  test('en los temas translúcidos el icono de Eliminar es rojizo y distinto del texto rosado', () => {
    for (const theme of ['cristal-oscuro', 'cristal-puro', 'macos'] as const) {
      const map = themeRoot(theme);
      const iconToken = map.get('--theme-glass-menu-error-icon');
      expect(iconToken, theme).toBeDefined();
      expect(iconToken, theme).not.toBe(map.get('--theme-glass-menu-error'));
      const icon = parseHex(iconToken!);
      const text = parseHex(map.get('--theme-glass-menu-error')!);
      expect(icon[0], `${theme}: icono rojizo`).toBeGreaterThan(icon[1] * 1.15);
      expect(icon[0], `${theme}: icono rojizo`).toBeGreaterThan(icon[2] * 1.15);
      expect(text[0], `${theme}: texto rosado`).toBeGreaterThan(text[1]);
      expect(text[0], `${theme}: texto rosado`).toBeGreaterThan(text[2]);
    }
  });

  test('los diálogos con mucho texto y el bloqueo conservan su opacidad con AA y el mismo color', () => {
    for (const theme of THEMES as readonly Theme[]) {
      const wheres = (DESKTOP_THEMES as readonly string[]).includes(theme) ? WHERES : (['webWhite', 'webBlack'] as const);
      for (const accent of ACCENTS as readonly Accent[]) {
        for (const tone of TONES as readonly Tone[]) {
          for (const where of wheres) {
            for (const level of [0, 0.6, 1]) {
              const result = renderMenu(theme, accent, tone, level, 0, where, {}, 'dialog');
              if (!result) continue;
              const { info, dialog } = result;
              const label = `${theme}/${accent}/${tone}/${where}/t${level}`;
              for (const [name, color] of [['texto', info.text], ['secundario', info.muted], ['Eliminar', info.error]] as const) {
                expect(contrast(color, dialog), `${label}: ${name}`).toBeGreaterThanOrEqual(4.5);
              }
              expect(contrast(info.primaryIcon, dialog), `${label}: icono`).toBeGreaterThanOrEqual(3);
              expect(contrast(info.errorIcon, dialog), `${label}: icono Eliminar`).toBeGreaterThanOrEqual(3);
              const asMenu = renderMenu(theme, accent, tone, level, 0, where);
              expect(asMenu, label).not.toBeNull();
              expect(info.surface, `${label}: mismo color`).toEqual(asMenu!.info.surface);
            }
          }
        }
      }
    }
  });

  test('un tema nuevo funciona sin declarar ningún --theme-glass-menu-*: los valores por defecto dan AA', () => {
    // Sin ajustes opcionales de menú solo actúan los valores por defecto de
    // glass-menu.css. (Cristal puro se excluye porque su velo --cp-10 y su
    // ventana al 45 % son suyos; el resto de temas de escritorio sirve de base.)
    for (const source of ['macos', 'grafito-oscuro', 'oled', 'cristal-oscuro'] as Theme[]) {
      for (const accent of ACCENTS as readonly Accent[]) {
        for (const tone of TONES as readonly Tone[]) {
          for (const level of LEVELS) {
            for (const style of STYLES) {
              if ((level === 0 || level === 1) && style.name !== 'translucent') continue;
              for (const where of WHERES) {
                if ((where === 'deskWhite' || where === 'deskBlack') && level > 0.6) continue;
                const result = renderMenu(source, accent, tone, level, style.offset, where, { ignoreMenuTokens: true });
                if (!result) continue;
                assertAA(result, `nuevo(${source})/${accent}/${tone}/t${level}/${style.name}/${where}`);
              }
            }
          }
        }
      }
    }
    for (const theme of THEMES as readonly Theme[]) {
      expect(themeCss(theme), theme).not.toContain('--theme-glass-menu-c:');
    }
    expect(menuSource).toContain('--glass-menu-fade-o: var(--theme-glass-menu-o, 35%)');
    expect(menuSource).toContain('--glass-menu-dense-o: var(--theme-glass-menu-dense-o, min(100%, calc(var(--glass-menu-fade-o) + 60%)))');
    expect(menuSource).toContain('--glass-menu-end-o: var(--theme-glass-menu-end-o, 25%)');
    expect(themeRoot('light').get('--glass-base')).toBeTruthy();
  });
});
