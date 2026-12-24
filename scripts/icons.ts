#!/usr/bin/env bun
/**
 * Genera todos los iconos desde los SVG de `src-tauri/icons/source/<id>/`.
 * Uso: bun scripts/icons.ts
 *
 * Para cambiar el icono predeterminado, cambia DEFAULT y vuelve a ejecutarlo.
 */
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const DEFAULT = 'k-globo';
const ICONS = [
  { id: 'k-globo', label: 'K-globo' },
  { id: 'quiubo', label: '¿Quiubo?' },
  { id: 'cruce', label: 'Cruce' },
  { id: 'voz', label: 'Voz' },
  { id: 'apertura', label: 'Apertura' },
  { id: 'q', label: 'Q de Quiubo' },
];

const root = join(import.meta.dir, '..');
const at = (path: string) => join(root, path);
const work = mkdtempSync(join(tmpdir(), 'kiub-icons-'));

/** Rasteriza un SVG con la CLI de Tauri del proyecto. */
function render(svg: string, sizes: number[]): Map<number, Buffer> {
  const out = mkdtempSync(join(work, 'png-'));
  const run = Bun.spawnSync([at('node_modules/.bin/tauri'), 'icon', at(svg), '-o', out, '--png', sizes.join(',')]);
  if (!run.success) throw new Error(`No se pudo rasterizar ${svg}: ${run.stderr}`);
  return new Map(sizes.map((size) => [size, readFileSync(join(out, `${size}x${size}.png`))]));
}

const uint32 = (value: number) => {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
};

/** Contenedor ICNS con PNG dentro. No repite las medidas 256 y 512 en 1x. */
function icns(pngs: Map<number, Buffer>): Buffer {
  const types: [string, number][] = [
    ['icp4', 16], ['icp5', 32], ['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic13', 256], ['ic14', 512], ['ic10', 1024],
  ];
  const body = Buffer.concat(
    types.flatMap(([type, size]) => [Buffer.from(type), uint32(pngs.get(size)!.length + 8), pngs.get(size)!]),
  );
  return Buffer.concat([Buffer.from('icns'), uint32(body.length + 8), body]);
}

/** Contenedor ICO con PNG dentro. */
function ico(entries: [number, Buffer][]): Buffer {
  const header = Buffer.alloc(6 + entries.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  let offset = header.length;
  entries.forEach(([size, png], index) => {
    const base = 6 + index * 16;
    header.writeUInt8(size % 256, base);
    header.writeUInt8(size % 256, base + 1);
    header.writeUInt16LE(1, base + 4);
    header.writeUInt16LE(32, base + 6);
    header.writeUInt32LE(png.length, base + 8);
    header.writeUInt32LE(offset, base + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...entries.map(([, png]) => png)]);
}

function save(path: string, data: Buffer | string): void {
  mkdirSync(join(at(path), '..'), { recursive: true });
  writeFileSync(at(path), data);
}

/** Iconos del paquete, bandeja, favicon y README con el icono predeterminado. */
function bundle(id: string): void {
  const source = `src-tauri/icons/source/${id}`;
  const big = render(`${source}/mac.svg`, [64, 128, 256, 512, 1024]);
  const small = render(`${source}/pequeno.svg`, [16, 32, 48, 64]);
  const tray = render(`${source}/bandeja.svg`, [22, 44]);
  const icons = 'src-tauri/icons';
  save(`${icons}/32x32.png`, small.get(32)!);
  save(`${icons}/128x128.png`, big.get(128)!);
  save(`${icons}/128x128@2x.png`, big.get(256)!);
  save(`${icons}/512x512.png`, big.get(512)!);
  save(`${icons}/icon.png`, big.get(512)!);
  save(`${icons}/icon.icns`, icns(new Map([...big, [16, small.get(16)!], [32, small.get(32)!]])));
  save(`${icons}/icon.ico`, ico([16, 32, 48, 64].map((size): [number, Buffer] => [size, small.get(size)!]).concat([[256, big.get(256)!]])));
  save(`${icons}/tray/tray.png`, tray.get(22)!);
  save(`${icons}/tray/tray@2x.png`, tray.get(44)!);
  // Linux pinta el PNG tal cual: el mosaico de color se ve en paneles claros y oscuros.
  save(`${icons}/tray/tray-linux.png`, small.get(64)!);
  copyFileSync(at(`${source}/pequeno.svg`), at('public/favicon.svg'));
  save('docs/capturas/icono.png', big.get(256)!);
}

/** Vista previa de Ajustes (96 px) y copia para el Dock y la ventana (256 px). */
function choices(): void {
  for (const { id } of ICONS) {
    const png = render(`src-tauri/icons/source/${id}/mac.svg`, [96, 256]);
    save(`public/app-icons/${id}.png`, png.get(96)!);
    save(`src-tauri/icons/builtin/${id}.png`, png.get(256)!);
  }
  save('src/data/app-icons.json', `${JSON.stringify({ default: DEFAULT, icons: ICONS }, null, 2)}\n`);
  const list = ICONS.map(({ id }) => `    ("${id}", include_bytes!("../../icons/builtin/${id}.png")),`).join('\n');
  save(
    'src-tauri/src/services/identity_icons.rs',
    `//! Generado por \`scripts/icons.ts\`; no editar a mano.

pub(super) const DEFAULT_ICON: &str = "${DEFAULT}";

#[rustfmt::skip]
pub(super) const BUILTIN_ICONS: [(&str, &[u8]); ${ICONS.length}] = [
${list}
];
`,
  );
}

try {
  bundle(DEFAULT);
  choices();
} finally {
  rmSync(work, { recursive: true, force: true });
}
