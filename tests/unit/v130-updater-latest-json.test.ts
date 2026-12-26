/**
 * U2 (1.3.0): `latest.json` publica también los paquetes de Linux (deb, rpm y Arch)
 * sin cambiar lo que ya leen macOS, la AppImage y la 1.2.0.
 */
import { afterEach, describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildLatestJson } from '../../scripts/release/latest-json';

const APP = 'KiubApp.app.tar.gz';
const IMAGE = 'KiubApp_1.3.0_amd64.AppImage';
const PACKAGES = [
  { key: 'linux-x86_64-deb', name: 'KiubApp_1.3.0_amd64.deb' },
  { key: 'linux-x86_64-rpm', name: 'KiubApp-1.3.0-1.x86_64.rpm' },
  { key: 'linux-x86_64-pacman', name: 'kiubapp-1.3.0-1-x86_64.pkg.tar.zst' },
] as const;
const BASE_NAMES = [APP, IMAGE];
const ALL_NAMES = [...BASE_NAMES, ...PACKAGES.map((item) => item.name)];
const API = 'https://api.github.com/repos/iPapiDiego/whatsapp-app/releases/assets';

const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const assetId = (name: string) => ALL_NAMES.indexOf(name) + 101;
const releaseAssets = ALL_NAMES.map((name) => ({ id: assetId(name), name }));

/** Carpeta de artefactos; `signature: null` deja el archivo sin `.sig`. */
function assets(files: Array<{ name: string; signature?: string | null }>): string {
  const dir = mkdtempSync(join(tmpdir(), 'kiub-latest-'));
  dirs.push(dir);
  for (const { name, signature = `firma de ${name}` } of files) {
    writeFileSync(join(dir, name), 'contenido');
    if (signature !== null) writeFileSync(join(dir, `${name}.sig`), `${signature}\n`);
  }
  return dir;
}

const signed = (...names: string[]) => names.map((name) => ({ name }));
const build = (dir: string) =>
  buildLatestJson({
    version: 'v1.3.0',
    pubDate: '2026-01-02T03:04:05.000Z',
    assetsDir: dir,
    releaseAssets,
  });
const entry = (name: string) => ({ signature: `firma de ${name}`, url: `${API}/${assetId(name)}` });

describe('latest.json con los paquetes de Linux', () => {
  test('añade deb, rpm y pacman con su firma y su URL', () => {
    const { platforms } = build(assets(signed(...ALL_NAMES)));
    for (const { key, name } of PACKAGES) expect(platforms[key]).toEqual(entry(name));
    expect(Object.keys(platforms).sort()).toEqual(
      ['darwin-aarch64', 'linux-x86_64', ...PACKAGES.map((item) => item.key)].sort(),
    );
  });

  test('macOS y la AppImage quedan igual que sin paquetes', () => {
    const before = build(assets(signed(...BASE_NAMES))).platforms;
    const after = build(assets(signed(...ALL_NAMES))).platforms;
    expect(after['darwin-aarch64']).toEqual(before['darwin-aarch64']!);
    expect(after['linux-x86_64']).toEqual(before['linux-x86_64']!);
    expect(after['linux-x86_64']).toEqual(entry(IMAGE));
    expect(Object.keys(before).sort()).toEqual(['darwin-aarch64', 'linux-x86_64']);
  });

  test('la 1.2.0 sigue pudiendo leerlo: versión y, en cada plataforma, firma y URL del repositorio', () => {
    const manifest = build(assets(signed(...ALL_NAMES)));
    expect(manifest.version).toBe('1.3.0');
    expect(Object.keys(manifest.platforms)).toHaveLength(5);
    for (const platform of Object.values(manifest.platforms)) {
      expect(Object.keys(platform).sort()).toEqual(['signature', 'url']);
      expect(platform.signature.length).toBeGreaterThan(0);
      expect(platform.url.startsWith(`${API}/`)).toBe(true);
      expect(platform.url.slice(API.length + 1)).toMatch(/^\d+$/);
    }
    // La 1.2.0 rechaza documentos de más de 512 KiB.
    expect(JSON.stringify(manifest).length).toBeLessThan(512 * 1024);
  });

  for (const { key, name } of PACKAGES) {
    const others = PACKAGES.filter((item) => item.key !== key);

    test(`si no se publica ${name} se omite solo ${key}`, () => {
      const present = others.map((item) => item.name);
      const { platforms } = build(assets(signed(...BASE_NAMES, ...present)));
      expect(platforms[key]).toBeUndefined();
      for (const other of others) expect(platforms[other.key]).toEqual(entry(other.name));
    });

    test(`${name} presente sin firma es un error`, () => {
      const dir = assets([...signed(...BASE_NAMES), { name, signature: null }]);
      expect(() => build(dir)).toThrow(`${name}.sig`);
    });

    test(`${name} con la firma vacía es un error`, () => {
      const dir = assets([...signed(...BASE_NAMES), { name, signature: '  ' }]);
      expect(() => build(dir)).toThrow(`${name}.sig`);
    });
  }

  test('un paquete sin id de asset en la versión es un error', () => {
    const name = 'KiubApp_9.9.9_amd64.deb';
    expect(() => build(assets(signed(...BASE_NAMES, name)))).toThrow('No hay id de asset');
  });

  test('dos paquetes para la misma clave son un error', () => {
    const second = 'KiubApp_1.2.0_amd64.deb';
    const dir = assets(signed(...BASE_NAMES, PACKAGES[0].name, second));
    expect(() => build(dir)).toThrow('más de un artefacto');
  });
});
