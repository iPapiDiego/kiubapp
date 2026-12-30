import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { expandedGlobalCss } from '../fixtures/expanded-global-css';

const THEMES = ['light', 'dark', 'grafito-oscuro', 'oled', 'cristal-oscuro', 'cristal-puro', 'macos'] as const;
const DESKTOP = ['grafito-oscuro', 'oled', 'cristal-oscuro', 'cristal-puro', 'macos'] as const;
const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const css = expandedGlobalCss();
const composerMenu = readFileSync(
  new URL('../../src/components/whatsapp/conversation/ComposerMenu.svelte', import.meta.url),
  'utf8',
);
const emojiPicker = readFileSync(
  new URL('../../src/components/whatsapp/conversation/EmojiPicker.svelte', import.meta.url),
  'utf8',
);

describe('superficie de menús de cristal', () => {
  test('la opacidad es viva en escritorio y opcional por tema; Claro y Oscuro usan el 96 % por defecto', () => {
    expect(css).toContain('--glass-menu-surface: color-mix(');
    expect(css).toContain('var(--glass-menu-surface) var(--glass-menu-alpha, var(--glass-menu-opacity, 96%))');
    expect(css).toContain('--glass-menu-tone-mix: var(--theme-glass-menu-tone-mix, 12%);');
    expect(css).toContain('--glass-menu-accent-mix: var(--theme-glass-menu-accent-mix, 0%);');
    expect(css).toContain('--glass-menu-panel-o:');
    expect(css).toContain('--glass-menu-end-o:');
    expect(css).not.toContain('--glass-menu-aa-o');
    expect(css).not.toContain('--glass-menu-floor');
    expect(css).toContain('--glass-menu-opacity: var(--theme-glass-menu-static-o, var(--theme-glass-menu-o, 96%));');
    // Opacidad a Transparencia 60 (ajuste opcional) y a 0 para los temas de escritorio.
    const expected60: Record<(typeof DESKTOP)[number], number> = {
      'cristal-puro': 28,
      macos: 50,
      'cristal-oscuro': 50,
      'grafito-oscuro': 90,
      oled: 90,
    };
    const expected0: Record<(typeof DESKTOP)[number], number> = {
      'cristal-puro': 95,
      macos: 90,
      'cristal-oscuro': 90,
      'grafito-oscuro': 100,
      oled: 100,
    };
    for (const theme of THEMES) {
      const themeCss = read(`src/styles/themes/${theme}.css`);
      expect(themeCss, theme).not.toContain('--theme-glass-menu-c');
      expect(themeCss, theme).not.toContain('--theme-glass-menu-focus-bg');
      if ((DESKTOP as readonly string[]).includes(theme)) {
        const o60 = Number(themeCss.match(/--theme-glass-menu-o:\s*(\d+)%/)?.[1]);
        const o0 = Number(themeCss.match(/--theme-glass-menu-dense-o:\s*(\d+)%/)?.[1]);
        const oEnd = Number(themeCss.match(/--theme-glass-menu-end-o:\s*(\d+)%/)?.[1]);
        expect(o60, theme).toBe(expected60[theme as (typeof DESKTOP)[number]]);
        expect(o0, theme).toBe(expected0[theme as (typeof DESKTOP)[number]]);
        expect(Number.isFinite(oEnd), `${theme} fin`).toBe(true);
        expect(oEnd, `${theme} fin`).toBeLessThan(o60);
        if (o60 < 90) {
          const dialog = Number(themeCss.match(/--theme-glass-dialog-o:\s*(\d+)%/)?.[1]);
          expect(Number.isFinite(dialog), `${theme} diálogo`).toBe(true);
          expect(dialog, `${theme} diálogo`).toBeGreaterThan(o60);
          expect(dialog, `${theme} diálogo`).toBeLessThanOrEqual(100);
        }
      } else {
        // Claro y Oscuro conservan su token opcional al 96 % (la opacidad por defecto de los temas con prisma).
        expect(themeCss.match(/--theme-glass-menu-o:\s*(\d+)%/)?.[1], theme).toBe('96');
      }
    }
    expect(css).toContain('--theme-glass-dialog-o');
    expect(read('src/styles/glass-menu.css')).not.toContain('backdrop-filter: none');
  });

  test('.glass-menu aplica un desenfoque real con prefijo WebKit, con el estilo y la saturación de la ventana', () => {
    expect(css).toContain('--glass-menu-blur: var(--desktop-blur, min(var(--glass-blur-menu, 32px), 20px));');
    expect(css).toContain('--glass-menu-saturation: var(--desktop-saturation, var(--theme-glass-saturation, 100%));');
    expect(css).toContain(
      '--glass-menu-filter: blur(var(--glass-menu-blur)) saturate(var(--glass-menu-saturation))',
    );
    expect(css).toContain('brightness(var(--theme-glass-menu-brightness, 0.42))');
    expect(css).toContain('--glass-menu-saturation: calc(var(--desktop-saturation, var(--theme-glass-saturation, 100%)) * 2.2);');
    expect(css).toContain('contrast(var(--theme-glass-menu-contrast, 1))');
    const rule = css.slice(
      css.indexOf('html:root:root:root:root:root:root :is('),
      css.indexOf('/* Los menús flotantes usan los colores del menú'),
    );
    expect(rule).toContain('-webkit-backdrop-filter: var(--glass-menu-filter) !important;');
    expect(rule).toContain('backdrop-filter: var(--glass-menu-filter) !important;');
    expect(rule).toContain('background-image: var(--glass-menu-layers, none) !important;');
    expect(css).toContain('--glass-menu-focus-bg');
    expect(css).toContain('--glass-menu-focus-color');
    expect(css).toContain('--glass-menu-primary');
    expect(css).toContain('--glass-menu-error');
    expect(css).toContain('--glass-menu-error-icon');
    expect(css).toContain('--glass-menu-danger-focus-bg');
    expect(css).toContain("html[data-window-backdrop='desktop'][data-specular='off']:root");
    expect(css).toContain("html[data-window-backdrop='desktop'][data-glass-extreme='on']:root");
    expect(css.match(/--glass-menu-filter: none;/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
  });

  test('los popovers del compositor salen del form con backdrop-filter', () => {
    for (const source of [composerMenu, emojiPicker]) {
      expect(source).toContain('document.body.appendChild(node)');
      expect(source).toContain('glass-menu fixed');
      expect(source).not.toContain('absolute bottom-full');
    }
  });
});
