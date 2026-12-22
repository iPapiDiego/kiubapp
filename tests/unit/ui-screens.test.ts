import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(root, path), 'utf8');
const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, '');

function cssRules(css: string): { selector: string; body: string }[] {
  const rules: { selector: string; body: string }[] = [];
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    rules.push({ selector: match[1].replace(/\s+/g, ' ').trim(), body: match[2] });
  }
  return rules;
}

function glassFloatRadiusOffenders(): string[] {
  const themeFiles = readdirSync(join(root, 'src/styles/themes'))
    .filter((file) => file.endsWith('.css'))
    .map((file) => `src/styles/themes/${file}`);
  const files = [...themeFiles, 'src/styles/global.css', 'src/styles/desktop-glass.css'];
  const offenders: string[] = [];
  for (const file of files) {
    for (const rule of cssRules(stripComments(read(file)))) {
      if (!/\.glass-float(?![\w-])/.test(rule.selector)) continue;
      for (const declaration of rule.body.matchAll(/border-radius\s*:\s*([^;]+)/g)) {
        const value = declaration[1].trim();
        if (/9999px|var\(--radius-full\)/.test(value)) {
          offenders.push(`${file}: ${rule.selector} { border-radius: ${value} }`);
        }
      }
    }
  }
  return offenders;
}

describe('pantallas de vinculación, bloqueo y QR', () => {
  test('ningún tema impone 9999px a .glass-float en general', () => {
    expect(glassFloatRadiusOffenders()).toEqual([]);
  });

  test('la forma la decide cada componente: píldoras rounded-full y tarjetas/diálogos rounded-2xl', () => {
    const pills = {
      'src/components/whatsapp/conversation/ConversationPane.svelte':
        /glass-float[^"]*rounded-full/,
      'src/components/whatsapp/conversation/Composer.svelte':
        /composer-form glass-float[^"]*rounded-full/,
      'src/components/whatsapp/conversation/VoiceRecorder.svelte':
        /glass-float[^"]*rounded-full/,
      'src/components/whatsapp/status/StatusView.svelte':
        /glass-float fixed[^"]*rounded-full/,
    };
    for (const [path, pattern] of Object.entries(pills)) {
      expect(read(path), path).toMatch(pattern);
    }
    const cards = [
      'src/components/whatsapp/LinkDevice.astro',
      'src/components/whatsapp/LockScreen.astro',
      'src/components/whatsapp/profile/ProfileQrDialog.svelte',
      'src/components/whatsapp/ComingSoon.astro',
    ];
    for (const path of cards) {
      const source = read(path);
      expect(source, path).toMatch(/glass-float[^"]*rounded-2xl/);
      expect(source, path).not.toMatch(/glass-float[^"]*rounded-full/);
    }
    expect(read('src/components/whatsapp/LockScreen.astro').match(/glass-float[^"]*rounded-2xl/g))
      .toHaveLength(2);
  });

  test('LinkDevice muestra el QR sobre blanco con margen, nítido, hasta 240 px y en dos columnas', () => {
    const link = read('src/components/whatsapp/LinkDevice.astro');
    const qrPanel = link.slice(link.indexOf('id="panel-qr"'), link.indexOf('id="panel-phone"'));
    expect(qrPanel).toContain('bg-white p-3');
    expect(qrPanel).toContain('max-w-60');
    expect(qrPanel).toContain('bg-white object-contain');
    expect(qrPanel).toContain('[image-rendering:pixelated]');
    expect(qrPanel).toContain('width="240"');
    expect(qrPanel).toContain('height="240"');
    expect(qrPanel).not.toContain('glass-tint');
    expect(qrPanel).toContain('text-[#3f4940]');
    expect(link).toContain('sm:grid-cols-[minmax(0,1fr)_292px]');
    expect(link).toContain('bg-error-container p-gutter-lg');
    expect(link).toContain('text-on-error-container');
    expect(link).not.toContain('bg-error-container/40');
  });

  test('Mi código QR usa el mismo marco blanco y muestra los errores fuera del QR', () => {
    const dialog = read('src/components/whatsapp/profile/ProfileQrDialog.svelte');
    expect(dialog).toContain('bg-white p-3');
    expect(dialog).toContain('max-w-60');
    expect(dialog).toContain('bg-white object-contain');
    expect(dialog).toContain('[image-rendering:pixelated]');
    expect(dialog).toContain('width="240"');
    expect(dialog).toContain('height="240"');
    expect(dialog).not.toContain('glass-field flex aspect-square');
    expect(dialog).toContain('text-[#3f4940]');
    expect(dialog).toContain('role="alert" class="text-body-sm text-error"');
    expect(dialog).toContain('min-h-11');
    expect(dialog).toContain('max-h-[calc(100dvh-2rem)]');
  });

  test('PinPad es accesible, compacto y centrado; Ajustes no corta el diálogo', () => {
    const pinPad = read('src/components/ui/PinPad.astro');
    expect(pinPad).toContain('pin-pad mx-auto w-full max-w-64');
    expect(pinPad).toContain('min-h-11');
    expect(pinPad).toContain('text-on-surface');
    expect(pinPad).toContain('focus-visible:outline-primary');
    expect(read('src/components/whatsapp/LockScreen.astro')).not.toContain(
      '[&_input]:border-glass-specular',
    );
    const settings = read('src/components/whatsapp/settings/SettingsPinDialog.astro');
    expect(settings).toContain('max-h-[calc(100dvh-2rem)]');
    expect(settings).toContain('min-h-5 text-body-md text-error');
    expect(settings.match(/min-h-11/g)?.length).toBeGreaterThanOrEqual(2);
  });

  test('la pantalla de bloqueo tiene fondo opaco en temas de escritorio', () => {
    const desktop = read('src/styles/desktop-glass.css');
    expect(desktop).toContain(
      "html[data-window-backdrop='desktop'] #lock-screen {\n  background-color: var(--window-fallback, #0f1510);\n}",
    );
  });
});
