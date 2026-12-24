import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '../..');
const read = (path: string) => readFileSync(join(root, path));
const catalog = JSON.parse(read('src/data/app-icons.json').toString()) as {
  default: string;
  icons: { id: string; label: string }[];
};
const side = (png: Buffer) => png.readUInt32BE(16);

describe('iconos', () => {
  test('K-globo es el predeterminado y hay seis con nombre', () => {
    expect(catalog.default).toBe('k-globo');
    expect(catalog.icons.map((icon) => icon.label)).toEqual(
      ['K-globo', '¿Quiubo?', 'Cruce', 'Voz', 'Apertura', 'Q de Quiubo'],
    );
  });

  test('cada icono tiene fuente, vista previa pequeña, copia para el Dock y sitio en Rust', () => {
    const rust = read('src-tauri/src/services/identity_icons.rs').toString();
    expect(rust).toContain(`DEFAULT_ICON: &str = "${catalog.default}"`);
    for (const { id } of catalog.icons) {
      expect(existsSync(join(root, `src-tauri/icons/source/${id}/mac.svg`))).toBe(true);
      expect(side(read(`public/app-icons/${id}.png`))).toBe(96);
      expect(side(read(`src-tauri/icons/builtin/${id}.png`))).toBe(256);
      expect(rust).toContain(`icons/builtin/${id}.png`);
    }
  });

  test('el instalador lleva las medidas esperadas y no engorda', () => {
    for (const [file, size] of [['32x32', 32], ['128x128', 128], ['128x128@2x', 256], ['512x512', 512]] as const) {
      expect(side(read(`src-tauri/icons/${file}.png`))).toBe(size);
    }
    expect(side(read('src-tauri/icons/tray/tray.png'))).toBe(22);
    expect(side(read('src-tauri/icons/tray/tray@2x.png'))).toBe(44);
    const icns = read('src-tauri/icons/icon.icns');
    expect(icns.subarray(0, 4).toString()).toBe('icns');
    expect(icns.readUInt32BE(4)).toBe(icns.length);
    expect(icns.length).toBeLessThan(600_000);
    expect(read('src-tauri/icons/icon.ico').readUInt16LE(2)).toBe(1);
    const builtins = catalog.icons.reduce((sum, { id }) => sum + statSync(join(root, `src-tauri/icons/builtin/${id}.png`)).size, 0);
    expect(builtins).toBeLessThan(250_000);
  });
});
