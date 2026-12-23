import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const ALL_THEMES = [
  'light',
  'dark',
  'macos',
  'grafito-oscuro',
  'oled',
  'cristal-oscuro',
  'cristal-puro',
] as const;
const DESKTOP_THEMES = ALL_THEMES.slice(2);

function themeCss(id: string): string {
  return read(`src/styles/themes/${id}.css`);
}

function declarations(source: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const match of source.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    map.set(match[1]!, match[2]!.trim());
  }
  return map;
}

function token(map: Map<string, string>, name: string): string {
  let value = map.get(name) ?? '';
  let guard = 0;
  while (value.startsWith('var(') && guard < 5) {
    value = map.get(value.slice(4, -1).trim()) ?? '';
    guard += 1;
  }
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`Token ${name} no resuelto: ${value}`);
  return value.toLowerCase();
}

function luminance(hex: string): number {
  const channels = [1, 3, 5]
    .map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722;
}

function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function mix(foreground: string, background: string, alpha: number): string {
  const channels = [1, 3, 5].map((offset) => {
    const fg = parseInt(foreground.slice(offset, offset + 2), 16);
    const bg = parseInt(background.slice(offset, offset + 2), 16);
    return Math.round(fg * alpha + bg * (1 - alpha))
      .toString(16)
      .padStart(2, '0');
  });
  return `#${channels.join('')}`;
}

describe('T9b · fila activa verde suave en Claro y Oscuro (#7)', () => {
  test('light y dark usan secondary-container al 90 % como el filtro activo', () => {
    for (const id of ['light', 'dark'] as const) {
      const map = declarations(themeCss(id));
      expect(map.get('--theme-glass-row-c')).toBe('var(--color-secondary-container)');
      expect(map.get('--theme-glass-row-o')).toBe('90%');
    }
    const settings = read('src/components/whatsapp/SettingsPanel.astro');
    expect(settings).toContain(
      'var(--theme-glass-row-c, var(--glass-base)) var(--glass-row-o)',
    );
  });

  test('texto e iconos dentro de la fila activa superan 4,5:1 y 3:1', () => {
    for (const id of ['light', 'dark'] as const) {
      const map = declarations(themeCss(id));
      const row = token(map, '--color-secondary-container');
      for (const backdrop of [
        token(map, '--color-background'),
        token(map, '--color-surface-container-lowest'),
      ]) {
        const active = mix(row, backdrop, 0.9);
        for (const fg of ['--color-on-surface', '--color-on-surface-variant', '--color-primary', '--color-error']) {
          expect(contrast(token(map, fg), active)).toBeGreaterThanOrEqual(4.5);
        }
        for (const icon of ['--color-primary', '--color-on-surface-variant']) {
          expect(contrast(token(map, icon), active)).toBeGreaterThanOrEqual(3);
        }
      }
      // Icono de categoría activa de Ajustes: primary con on-primary sobre el fondo activo.
      const primary = token(map, '--color-primary');
      expect(contrast(primary, token(map, '--color-on-primary'))).toBeGreaterThanOrEqual(4.5);
      const active = mix(row, token(map, '--color-surface-container-lowest'), 0.9);
      expect(contrast(primary, active)).toBeGreaterThanOrEqual(3);
    }
  });

  test('los cinco temas de escritorio conservan su fila activa', () => {
    const desktop = read('src/styles/desktop-glass.css');
    expect(desktop).toContain(
      "html[data-window-backdrop='desktop'][data-theme]:root:root:root :is(.glass-row-active, .glass-chip[aria-pressed='true'], #settings-panel .settings-category[aria-current], #settings-panel .settings-option[aria-pressed='true'], #nav-rail [data-section='profile'][aria-current='page'])",
    );
    expect(desktop).toMatch(
      /background-color: var\(--color-secondary-container\) !important;\s*background-image: none !important;\s*color: var\(--color-on-surface\) !important;/,
    );
    for (const id of DESKTOP_THEMES) {
      const map = declarations(themeCss(id));
      expect(map.has('--theme-glass-row-c')).toBe(true);
      expect(map.get('--theme-glass-row-o')).not.toBe('90%');
    }
  });
});

describe('T9b · contador de llamadas perdidas en rojo (#8)', () => {
  test('CallsListPane pinta el contador con error y error-container', () => {
    const calls = read('src/components/whatsapp/calls/CallsListPane.svelte');
    expect(calls).toContain('bg-error-container');
    expect(calls).toContain('text-error');
    expect(calls).not.toContain('text-tertiary');
  });

  test('--color-error sobre --color-error-container alcanza 4,5:1 en los 7 temas', () => {
    for (const id of ALL_THEMES) {
      const map = declarations(themeCss(id));
      expect(
        contrast(token(map, '--color-error'), token(map, '--color-error-container')),
      ).toBeGreaterThanOrEqual(4.5);
      const error = token(map, '--color-error');
      for (const surface of [
        '--color-surface',
        '--color-surface-container-lowest',
        '--color-surface-container-high',
        '--color-background',
        '--color-secondary-container',
        '--glass-base',
      ]) {
        expect(contrast(error, token(map, surface))).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});

describe('T9b · contraste de avatares, subtítulo y filtro activo (#11, #12, #13)', () => {
  test('iniciales de Estados en los 5 temas de escritorio con fondo opaco', () => {
    const desktopGlass = read('src/styles/desktop-glass.css');
    expect(desktopGlass).toContain('.status-avatar.bg-primary-container');
    expect(desktopGlass).toContain('background-color: var(--color-primary-container);');
    expect(read('src/components/whatsapp/status/StatusRow.svelte')).toContain('status-avatar');
    expect(read('src/components/whatsapp/status/StatusViewer.svelte')).toContain('status-avatar');
    for (const id of DESKTOP_THEMES) {
      const map = declarations(themeCss(id));
      const ratio = contrast(
        token(map, '--color-on-primary-container'),
        token(map, '--color-primary-container'),
      );
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('los demás avatares (grupo y directo) cumplen 4,5:1 en los 7 temas', () => {
    for (const id of ALL_THEMES) {
      const map = declarations(themeCss(id));
      expect(
        contrast(
          token(map, '--color-on-primary-container'),
          token(map, '--color-primary-container'),
        ),
      ).toBeGreaterThanOrEqual(4.5);
      expect(
        contrast(
          token(map, '--color-on-secondary-container'),
          token(map, '--color-secondary-container'),
        ),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });

  test('avatar YO y filtro activo en Claro superan 4,5:1', () => {
    const light = declarations(themeCss('light'));
    const fg = token(light, '--color-on-secondary-container');
    const bg = token(light, '--color-secondary-container');
    expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5);
    for (const backdrop of [
      token(light, '--color-surface-container-lowest'),
      token(light, '--color-background'),
    ]) {
      const active = mix(bg, backdrop, 0.9);
      expect(contrast(fg, active)).toBeGreaterThanOrEqual(4.5);
    }
    expect(read('src/components/whatsapp/NavRail.astro')).toContain('text-on-secondary-container');
    expect(read('src/components/whatsapp/status/StatusListPane.svelte')).toContain(
      'text-on-secondary-container',
    );
  });

  test('subtítulo de Llamadas en macOS usa token de texto con 4,5:1', () => {
    const detail = read('src/components/whatsapp/calls/CallDetail.svelte');
    expect(detail).toContain(
      'text-body-sm text-on-surface-variant">Se abre en la app oficial de WhatsApp',
    );
    expect(detail).not.toContain('text-body-sm text-primary">Se abre en la app oficial');
    const macos = declarations(themeCss('macos'));
    // Peor caso de la cabecera de Llamadas: velo de ventana del tema sobre blanco.
    const veil = Number(themeCss('macos').match(/--theme-window-veil-o: (\d+)%/)?.[1]) / 100;
    const backdrop = mix(token(macos, '--window-fallback'), '#ffffff', veil);
    expect(contrast(token(macos, '--color-on-surface-variant'), backdrop)).toBeGreaterThanOrEqual(4.5);
  });
});

describe('T9b · muestras de la tarjeta de tema elegida (#15)', () => {
  test('todas las muestras llevan borde propio y la elegida usa on-primary', () => {
    const appearance = read('src/components/whatsapp/settings/SettingsAppearance.astro');
    expect(appearance.match(/data-theme-swatch/g)?.length).toBe(2);
    const panel = read('src/components/whatsapp/SettingsPanel.astro');
    expect(panel).toContain('#settings-panel [data-theme-swatch]');
    expect(panel).toContain(
      "#settings-panel .settings-option[aria-pressed='true'] [data-theme-swatch]",
    );
    expect(panel).toContain('border-color: var(--color-on-primary);');
    for (const id of ['light', 'dark'] as const) {
      const map = declarations(themeCss(id));
      expect(
        contrast(token(map, '--color-on-primary'), token(map, '--color-primary')),
      ).toBeGreaterThanOrEqual(3);
    }
  });
});
