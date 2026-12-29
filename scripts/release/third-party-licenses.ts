/**
 * Reúne en THIRD_PARTY_LICENSES.txt los textos de licencia y avisos de copyright de lo que va
 * dentro del binario (módulos Go, crates, paquetes JS e iconos) para macOS arm64 y Linux x86_64.
 * Sin red propia ni dependencias: lee las cachés locales. Falla si falta algún texto.
 *
 *   bun scripts/release/third-party-licenses.ts
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export interface Component {
  id: string;
  texts: string[];
}

const root = resolve(import.meta.dir, '../..');
const OUTPUT = 'THIRD_PARTY_LICENSES.txt';
const RUST_TARGETS = ['aarch64-apple-darwin', 'x86_64-unknown-linux-gnu'];
const GO_TARGETS = [['darwin', 'arm64'], ['linux', 'amd64']];
/** Paquetes JS cuyo código (o CSS) acaba en el paquete. Un import nuevo debe añadirse aquí. */
const JS_PACKAGES = ['@astrojs/svelte', '@tauri-apps/api', 'astro', 'clsx', 'devalue', 'esm-env', 'svelte', 'tailwindcss'];

export const licenseFiles = (names: string[]): string[] =>
  names.filter((n) => /^(licen[cs]e|copying|copyright|notice|patents|unlicense)([-._].*)?$/i.test(n) && !/logo|\.(rs|go|ts|js)$/i.test(n));

export function bareImports(code: string): string[] {
  const found = new Set<string>();
  for (const match of code.matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*|@import\s+)['"]([^'"]+)['"]/g)) {
    const spec = match[1];
    if (/^[./]/.test(spec) || spec.includes(':')) continue;
    found.add(spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/'));
  }
  return [...found].sort();
}

export function render(components: Component[]): string {
  const missing = components.filter((c) => !c.texts.some((t) => t.trim()));
  if (missing.length) throw new Error(`Sin texto de licencia: ${missing.map((c) => c.id).join(', ')}`);
  const byText = new Map<string, Set<string>>();
  for (const { id, texts } of components) {
    for (const raw of texts) {
      const text = raw.replace(/\r\n/g, '\n').trim();
      if (text) byText.set(text, (byText.get(text) ?? new Set()).add(id));
    }
  }
  const blocks = [...byText].map(([text, ids]) => `${'='.repeat(78)}\n${[...ids].join(', ')}\n${'-'.repeat(78)}\n${text}\n`);
  return `Licencias y avisos de copyright de terceros incluidos en WhatsApp (whatsapp-app).\n\n${blocks.join('\n')}`;
}

const read = (path: string) => readFileSync(path, 'utf8');
const textsIn = (dir: string) => licenseFiles(readdirSync(dir)).map((n) => join(dir, n)).filter((p) => statSync(p).isFile()).map(read);

function run(command: string[], cwd: string, env: Record<string, string> = {}): string {
  const out = Bun.spawnSync(command, { cwd, env: { ...process.env, ...env } as Record<string, string> });
  if (!out.success) throw new Error(`${command.join(' ')}: ${out.stderr.toString().trim()}`);
  return out.stdout.toString();
}

function goComponents(): Component[] {
  const sidecar = join(root, 'sidecar');
  const modules = new Map<string, string>();
  for (const [GOOS, GOARCH] of GO_TARGETS) {
    const list = run(['go', 'list', '-deps', '-f', '{{with .Module}}{{if not .Main}}{{.Path}} {{.Version}}\t{{.Dir}}{{end}}{{end}}', '.'], sidecar, { GOOS, GOARCH, CGO_ENABLED: '0' });
    for (const line of list.split('\n').filter(Boolean)) {
      const [id, dir] = line.split('\t');
      modules.set(id, dir);
    }
  }
  const goroot = run(['go', 'env', 'GOROOT'], sidecar).trim();
  // Homebrew deja LICENSE un nivel por encima de GOROOT.
  const std = [goroot, dirname(goroot)].map((d) => join(d, 'LICENSE')).find(existsSync);
  return [
    { id: 'Go (biblioteca estándar)', texts: std ? [read(std), ...[join(goroot, 'PATENTS')].filter(existsSync).map(read)] : [] },
    ...[...modules].map(([id, dir]) => ({ id, texts: textsIn(dir) })),
  ];
}

interface CargoPackage { id: string; name: string; version: string; license: string | null; authors: string[]; manifest_path: string; targets: { kind: string[] }[] }
interface CargoMetadata { packages: CargoPackage[]; resolve: { root: string; nodes: { id: string; deps: { pkg: string; dep_kinds: { kind: string | null }[] }[] }[] } }

/** Crates enlazados en el binario: dependencias normales, sin macros de compilación. */
function linkedCrates(meta: CargoMetadata): CargoPackage[] {
  const packages = new Map(meta.packages.map((p) => [p.id, p]));
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const queue = [meta.resolve.root];
  while (queue.length) {
    const id = queue.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const dep of nodes.get(id)!.deps) {
      const macro = packages.get(dep.pkg)!.targets.some((t) => t.kind.includes('proc-macro'));
      if (!macro && dep.dep_kinds.some((k) => k.kind === null)) queue.push(dep.pkg);
    }
  }
  seen.delete(meta.resolve.root);
  return [...seen].map((id) => packages.get(id)!);
}

/** Paquetes publicados sin archivo de licencia: de dónde sale su texto. Nada se rellena solo. */
const SHIPS_NO_FILE: Record<string, 'MIT' | 'Apache-2.0' | { sibling: string }> = {
  'alloc-stdlib': { sibling: 'alloc-no-stdlib' },
  selectors: { sibling: 'cssparser' },
  block2: 'MIT', dlopen2: 'MIT', objc2: 'MIT', 'objc2-encode': 'MIT', 'objc2-foundation': 'MIT',
  dasp_sample: 'Apache-2.0', dispatch2: 'Apache-2.0', 'libappindicator-sys': 'Apache-2.0', 'mac-notification-sys': 'Apache-2.0',
  'objc2-app-kit': 'Apache-2.0', 'objc2-audio-toolbox': 'Apache-2.0', 'objc2-av-foundation': 'Apache-2.0',
  'objc2-core-audio': 'Apache-2.0', 'objc2-core-audio-types': 'Apache-2.0', 'objc2-core-foundation': 'Apache-2.0',
  'objc2-core-graphics': 'Apache-2.0', 'objc2-exception-helper': 'Apache-2.0', 'objc2-io-surface': 'Apache-2.0',
  'objc2-osa-kit': 'Apache-2.0', 'objc2-quartz-core': 'Apache-2.0', 'objc2-quick-look-thumbnailing': 'Apache-2.0', 'objc2-uniform-type-identifiers': 'Apache-2.0',
  'objc2-user-notifications': 'Apache-2.0', 'objc2-web-kit': 'Apache-2.0',
};

function rustComponents(): Component[] {
  const crates = new Map<string, CargoPackage>();
  for (const target of RUST_TARGETS) {
    const json = run(['cargo', 'metadata', '--format-version', '1', '--locked', '--filter-platform', target], join(root, 'src-tauri'));
    for (const crate of linkedCrates(JSON.parse(json))) crates.set(crate.id, crate);
  }
  const rustDocs = join(run(['rustc', '--print', 'sysroot'], root).trim(), 'share/doc/rust');
  const dirOf = (c: CargoPackage) => dirname(c.manifest_path);
  const texts = (crate: CargoPackage): string[] => {
    const own = textsIn(dirOf(crate));
    // libopus se compila dentro: su aviso está en la carpeta del código C.
    if (crate.name === 'opusic-sys') own.push(...textsIn(join(dirOf(crate), 'opus')));
    const source = SHIPS_NO_FILE[crate.name];
    if (own.length || !source) return own;
    if (typeof source !== 'string') {
      const sibling = [...crates.values()].find((c) => c.name === source.sibling);
      return sibling ? textsIn(dirOf(sibling)) : [];
    }
    if (!crate.license?.includes(source)) return [];
    const authors = crate.authors.length ? crate.authors.join(', ') : 'no declarados';
    const note = `${crate.name} se publica sin archivo de licencia ni aviso de copyright. Licencia declarada: ${crate.license}. Autores declarados: ${authors}.`;
    return [note, read(join(rustDocs, 'licenses', `${source}.txt`))];
  };
  const stdNotices = read(join(rustDocs, 'COPYRIGHT-library.html')).replace(/<style[\s\S]*?<\/style>|<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n');
  return [
    { id: 'Rust (biblioteca estándar)', texts: [stdNotices] },
    ...[...crates.values()].map((c) => ({ id: `${c.name} ${c.version}`, texts: texts(c) })),
  ];
}

function jsComponents(): Component[] {
  const sources = [...new Bun.Glob('src/**/*.{ts,svelte,astro,css}').scanSync(root)];
  const unknown = bareImports(sources.map((p) => read(join(root, p))).join('\n')).filter((n) => !JS_PACKAGES.includes(n));
  if (unknown.length) throw new Error(`Paquetes importados fuera de JS_PACKAGES: ${unknown.join(', ')}`);
  return [
    { id: 'Material Symbols (iconos, Google LLC)', texts: [read(join(root, 'src/assets/icons/LICENSE.md'))] },
    ...JS_PACKAGES.map((name) => {
      const dir = join(root, 'node_modules', name);
      return { id: `${name} ${JSON.parse(read(join(dir, 'package.json'))).version}`, texts: textsIn(dir) };
    }),
  ];
}

if (import.meta.main) {
  const components = [...goComponents(), ...rustComponents(), ...jsComponents()].sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(join(root, OUTPUT), render(components));
  console.log(`${OUTPUT}: ${components.length} componentes.`);
}
