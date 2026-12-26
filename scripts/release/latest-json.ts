#!/usr/bin/env bun
/**
 * Genera `latest.json` para el actualizador de Tauri desde los artefactos de
 * una versión y sus `.sig`, usando las URL de la API de GitHub.
 */
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// A propósito el nombre antiguo del repositorio (ahora `kiubapp`): la 1.0.1 solo admite
// descargas con esta ruta y GitHub la redirige al nuevo.
export const REPO = 'iPapiDiego/whatsapp-app';
export const API_BASE = 'https://api.github.com';

export interface ReleaseAsset {
  id: number;
  name: string;
}

export interface LatestPlatform {
  signature: string;
  url: string;
}

export interface LatestManifest {
  version: string;
  notes: string;
  pub_date: string;
  platforms: Record<string, LatestPlatform>;
}

export interface BuildLatestOptions {
  version: string;
  notes?: string;
  pubDate?: string;
  assetsDir: string;
  releaseAssets: ReleaseAsset[];
  repo?: string;
  apiBase?: string;
}

export function normalizeVersion(raw: string): string {
  const value = raw.trim().replace(/^v/i, '');
  if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(value)) {
    throw new Error(`Versión inválida: ${raw}`);
  }
  return value;
}

export function assetApiUrl(
  assetId: number,
  repo = REPO,
  apiBase = API_BASE,
): string {
  if (!Number.isInteger(assetId) || assetId <= 0) {
    throw new Error('El identificador de asset debe ser un entero positivo.');
  }
  return `${apiBase.replace(/\/$/, '')}/repos/${repo}/releases/assets/${assetId}`;
}

/** Deduce el target de Tauri a partir del nombre del artefacto y su arquitectura. */
export function updaterTargetForFile(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  const app = lower.endsWith('.app.tar.gz');
  const appImage = lower.endsWith('.appimage.tar.gz') || lower.endsWith('.appimage');
  if (!app && !appImage) return null;
  const arm = /(?:^|[_.-])(aarch64|arm64)(?:[_.-]|$)/.test(lower);
  const x64 = /(?:^|[_.-])(x86_64|x64|amd64)(?:[_.-]|$)/.test(lower);
  let arch: string | null = null;
  if (arm) arch = 'aarch64';
  else if (x64) arch = 'x86_64';
  else if (app) arch = 'aarch64'; // build-macos.sh solo compila Apple Silicon
  if (!arch) return null;
  return app ? `darwin-${arch}` : `linux-${arch}`;
}

/** Targets específicos para paquetes firmados de Linux x86-64. */
export function linuxPackageTargetForFile(fileName: string): string | null {
  const name = fileName.toLowerCase();
  if (!/(?:^|[_.-])(x86_64|x64|amd64)(?:[_.-]|$)/.test(name)) return null;
  if (name.endsWith('.deb')) return 'linux-x86_64-deb';
  if (name.endsWith('.rpm')) return 'linux-x86_64-rpm';
  if (name.endsWith('.pkg.tar.zst')) return 'linux-x86_64-pacman';
  return null;
}

export function buildLatestJson(options: BuildLatestOptions): LatestManifest {
  const repo = options.repo ?? REPO;
  const apiBase = options.apiBase ?? API_BASE;
  const version = normalizeVersion(options.version);
  const names = readdirSync(options.assetsDir).sort();
  const assetIds = new Map<string, number>();
  for (const asset of options.releaseAssets) {
    if (typeof asset?.name === 'string' && Number.isInteger(asset.id) && asset.id > 0) {
      assetIds.set(asset.name, asset.id);
    }
  }
  const platforms: Record<string, LatestPlatform> = {};
  const targets = new Set<string>();
  for (const name of names) {
    const target = updaterTargetForFile(name) ?? linuxPackageTargetForFile(name);
    if (!target) continue;
    if (targets.has(target)) throw new Error(`Hay más de un artefacto para ${target}: ${name}`);
    targets.add(target);
  }
  for (const name of names) {
    const target = updaterTargetForFile(name) ?? linuxPackageTargetForFile(name);
    if (!target) continue;
    if (platforms[target]) {
      throw new Error(`Hay más de un artefacto para ${target}: ${name}`);
    }
    const sigPath = join(options.assetsDir, `${name}.sig`);
    if (!existsSync(sigPath)) {
      throw new Error(`Falta la firma ${name}.sig`);
    }
    const signature = readFileSync(sigPath, 'utf8').trim();
    if (!signature) {
      throw new Error(`La firma ${name}.sig está vacía`);
    }
    const assetId = assetIds.get(name);
    if (!assetId) {
      throw new Error(`No hay id de asset de GitHub para ${name}`);
    }
    platforms[target] = { signature, url: assetApiUrl(assetId, repo, apiBase) };
  }
  if (Object.keys(platforms).length === 0) {
    throw new Error(
      'No se encontraron artefactos de actualización (.app.tar.gz o .AppImage.tar.gz).',
    );
  }
  return {
    version,
    notes: (options.notes ?? '').trim(),
    pub_date: options.pubDate ?? new Date().toISOString(),
    platforms,
  };
}

interface CliArgs {
  version: string;
  notes: string;
  pubDate?: string;
  assetsDir: string;
  releaseJson: string;
  out: string;
  repo: string;
  apiBase: string;
}

function parseArgs(argv: string[]): CliArgs {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (!key.startsWith('--')) throw new Error(`Argumento inesperado: ${key}`);
    const value = argv[index + 1];
    if (value === undefined) throw new Error(`Falta el valor de ${key}`);
    values.set(key.slice(2), value);
    index += 1;
  }
  const version = values.get('version');
  const assetsDir = values.get('assets-dir');
  const releaseJson = values.get('release-json');
  if (!version || !assetsDir || !releaseJson) {
    throw new Error(
      'Uso: latest-json.ts --version X.Y.Z --assets-dir DIR --release-json FILE [--notes-file FILE | --notes TEXTO] [--pub-date ISO] [--out FILE]',
    );
  }
  let notes = values.get('notes') ?? '';
  const notesFile = values.get('notes-file');
  if (notesFile) notes = readFileSync(notesFile, 'utf8');
  return {
    version,
    notes,
    pubDate: values.get('pub-date'),
    assetsDir,
    releaseJson,
    out: values.get('out') ?? 'latest.json',
    repo: values.get('repo') ?? REPO,
    apiBase: values.get('api-base') ?? API_BASE,
  };
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const release = JSON.parse(readFileSync(args.releaseJson, 'utf8')) as {
    assets?: ReleaseAsset[];
  };
  const manifest = buildLatestJson({
    version: args.version,
    notes: args.notes,
    pubDate: args.pubDate,
    assetsDir: args.assetsDir,
    releaseAssets: release.assets ?? [],
    repo: args.repo,
    apiBase: args.apiBase,
  });
  writeFileSync(args.out, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`latest.json generado con ${Object.keys(manifest.platforms).length} plataformas.`);
}

if (import.meta.main) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'No se pudo generar latest.json');
    process.exit(1);
  }
}
