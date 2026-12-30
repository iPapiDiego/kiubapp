/**
 * Medición de rendimiento de KiubApp (C9): acepta la carpeta del código a medir,
 * compila en un árbol temporal reutilizando node_modules y cachés, y devuelve JSON.
 *
 * Uso: bun scripts/perf/run.ts --folder <carpeta> [--out <json>] [--label <texto>]
 */
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { measureSidecar } from './sidecar';
import { summarize } from './stats';
import { measureUi } from './ui';

interface Cli {
  folder: string;
  out: string;
  label: string;
  runs: number;
  warmups: number;
  only: 'all' | 'ui' | 'sidecar';
  nodeModules: string;
}

function parseCli(argv: string[]): Cli {
  const cli: Cli = {
    folder: '',
    out: '',
    label: '',
    runs: 10,
    warmups: 1,
    only: 'all',
    nodeModules: '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    const value = (): string => {
      i += 1;
      const next = argv[i];
      if (next === undefined) throw new Error(`Falta el valor de ${arg}`);
      return next;
    };
    if (arg === '--folder') cli.folder = value();
    else if (arg === '--out') cli.out = value();
    else if (arg === '--label') cli.label = value();
    else if (arg === '--runs') cli.runs = Number(value());
    else if (arg === '--warmups') cli.warmups = Number(value());
    else if (arg === '--only') cli.only = value() as Cli['only'];
    else if (arg === '--node-modules') cli.nodeModules = value();
    else if (!arg.startsWith('-') && !cli.folder) cli.folder = arg;
    else throw new Error(`Opción no reconocida: ${arg}`);
  }
  if (!cli.folder) throw new Error('Indica la carpeta a medir con --folder <carpeta>');
  if (!['all', 'ui', 'sidecar'].includes(cli.only)) throw new Error('--only debe ser all, ui o sidecar');
  if (!Number.isInteger(cli.runs) || cli.runs < 1) throw new Error('--runs debe ser un entero positivo');
  if (!Number.isInteger(cli.warmups) || cli.warmups < 0) throw new Error('--warmups debe ser un entero no negativo');
  return cli;
}

function run(cmd: string, args: string[], cwd: string, env: Record<string, string> = {}): string {
  const result = spawnSync(cmd, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const tail = `${result.stdout ?? ''}\n${result.stderr ?? ''}`.trim().slice(-1800);
    throw new Error(`Falló ${cmd} ${args.join(' ')} (código ${result.status}):\n${tail}`);
  }
  return result.stdout ?? '';
}

function log(message: string): void {
  process.stderr.write(`[perf] ${message}\n`);
}

function findNodeModules(measured: string, explicit: string): string {
  if (explicit) {
    const path = resolve(explicit);
    if (!existsSync(path)) throw new Error(`No existe --node-modules: ${path}`);
    return path;
  }
  const own = join(measured, 'node_modules');
  if (existsSync(own)) return own;
  const reused = join(import.meta.dir, '..', '..', 'node_modules');
  if (existsSync(reused)) return reused;
  throw new Error('No se encontró node_modules; indica --node-modules <carpeta>');
}

function buildFrontend(measured: string, tmpRoot: string, nodeModules: string): string {
  const target = join(tmpRoot, 'frontend');
  mkdirSync(target, { recursive: true });
  for (const name of ['src', 'public', 'package.json', 'astro.config.mjs', 'tsconfig.json']) {
    const source = join(measured, name);
    if (!existsSync(source)) throw new Error(`Falta ${name} en la carpeta a medir`);
    cpSync(source, join(target, name), { recursive: true });
  }
  const fixtures = join(measured, 'tests', 'fixtures');
  if (existsSync(fixtures)) {
    mkdirSync(join(target, 'tests'), { recursive: true });
    cpSync(fixtures, join(target, 'tests', 'fixtures'), { recursive: true });
  }
  symlinkSync(nodeModules, join(target, 'node_modules'), 'dir');
  log('compilando interfaz (Astro) en árbol temporal');
  run('bun', ['run', 'build'], target, { ASTRO_TELEMETRY_DISABLED: '1' });
  const dist = join(target, 'dist');
  if (!existsSync(join(dist, 'index.html'))) throw new Error('La compilación no generó dist/index.html');
  return dist;
}

function buildSidecar(measured: string, tmpRoot: string, seedSource: string): { binary: string; seed: string } {
  const source = join(measured, 'sidecar');
  if (!existsSync(join(source, 'go.mod'))) throw new Error('Falta sidecar/go.mod en la carpeta a medir');
  const target = join(tmpRoot, 'sidecar');
  cpSync(source, target, { recursive: true });
  const seedDir = join(target, 'perfseed');
  mkdirSync(seedDir, { recursive: true });
  cpSync(seedSource, join(seedDir, 'main.go'));
  mkdirSync(join(tmpRoot, 'bin'), { recursive: true });
  const binary = join(tmpRoot, 'bin', 'wa-sidecar');
  const seed = join(tmpRoot, 'bin', 'seed');
  const env = { GOPROXY: 'off' };
  log('compilando sidecar y generador sintético (caché de Go)');
  run('go', ['build', '-o', binary, '.'], target, env);
  run('go', ['build', '-o', seed, './perfseed'], target, env);
  return { binary, seed };
}

async function main(): Promise<void> {
  const cli = parseCli(process.argv.slice(2));
  const measured = resolve(cli.folder);
  if (!existsSync(measured)) throw new Error(`No existe la carpeta: ${measured}`);
  let version: string | null = null;
  try {
    version = (JSON.parse(readFileSync(join(measured, 'package.json'), 'utf8')) as { version?: string }).version ?? null;
  } catch {
    version = null;
  }
  const tmpRoot = resolve(
    process.env.PERF_TMP_ROOT ??
      `${process.env.TMPDIR ?? '/tmp'}/kiubapp-perf-run-${Date.now()}-${process.pid}`,
  );
  mkdirSync(tmpRoot, { recursive: true });
  const startedAt = new Date().toISOString();
  let ui: Awaited<ReturnType<typeof measureUi>> | null = null;
  let sidecar: { measurement: Awaited<ReturnType<typeof measureSidecar>>; methodNote: string } | null = null;
  try {
    if (cli.only !== 'sidecar') {
      const nodeModules = findNodeModules(measured, cli.nodeModules);
      const dist = buildFrontend(measured, tmpRoot, nodeModules);
      log(`midiendo interfaz: ${cli.warmups} calentamiento + ${cli.runs} repeticiones`);
      ui = await measureUi(dist, cli.runs, cli.warmups, tmpRoot);
    }
    if (cli.only !== 'ui') {
      const seedSource = join(import.meta.dir, 'seed', 'main.go');
      const { binary, seed } = buildSidecar(measured, tmpRoot, seedSource);
      const dataDir = join(tmpRoot, 'sidecar-data');
      const cacheDir = join(tmpRoot, 'sidecar-cache');
      mkdirSync(dataDir, { recursive: true });
      mkdirSync(cacheDir, { recursive: true });
      log('generando base cifrada sintética de 500 MiB (mismos datos que startup_benchmark_test)');
      run(seed, [dataDir], tmpRoot);
      const databaseBytes = statSync(join(dataDir, 'chats.db')).size;
      log(`midiendo sidecar: ${cli.warmups} calentamiento + ${cli.runs} repeticiones`);
      const measuredSidecar = await measureSidecar(
        binary,
        dataDir,
        cacheDir,
        databaseBytes,
        cli.runs,
        cli.warmups,
      );
      sidecar = {
        measurement: measuredSidecar,
        methodNote: 'binario real del sidecar, data-dir con chats.db cifrada sintética de 500 MiB, clave por tubería --key-fd 3',
      };
    }
  } finally {
    rmSync(tmpRoot, { recursive: true, force: true });
  }

  const result: Record<string, unknown> = {
    schema: 1,
    label: cli.label || version || basename(measured),
    version,
    source_folder: basename(measured),
    measured_at: startedAt,
    warmups: cli.warmups,
    repetitions: cli.runs,
    machine: {
      platform: process.platform,
      arch: process.arch,
      cpus: (await import('node:os')).cpus().length,
      cpu: (await import('node:os')).cpus()[0]?.model ?? null,
      bun: Bun.version,
    },
    methods: {
      ui: 'interfaz compilada servida en localhost y abierta en Chrome headless (sin ventana), modo demo con datos inventados; no mide la app nativa ni WKWebView',
      sidecar: sidecar?.methodNote ?? null,
    },
    measurements: {},
  };
  const measurements: Record<string, unknown> = {};
  if (ui) {
    measurements.ui = {
      startup_ms: summarize(ui.metricSamples.startupMs, 'ms'),
      chat_switch_ms: summarize(ui.metricSamples.chatSwitchMs, 'ms'),
      memory_after_20_chats_mb: summarize(ui.metricSamples.memoryAfter20ChatsMb, 'MiB'),
      warmup: {
        startup_ms: ui.warmup.startupMs,
        chat_switch_ms: ui.warmup.chatSwitchMs,
        memory_after_20_chats_mb: ui.warmup.memoryAfter20ChatsMb,
      },
      runs: ui.runs,
      notes: {
        chat_switch_ms: 'cada repetición es la mediana de 12 cambios entre los chats activos de la demo',
        memory_after_20_chats_mb:
          'usedJSHeapSize del renderer tras abrir 20 chats distintos (activos, canales, comunidades y archivados) y forzar GC',
      },
    };
  }
  if (sidecar) {
    measurements.sidecar = {
      start_ms: summarize(sidecar.measurement.runs.map((item) => item.ms), 'ms'),
      warmup_ms: sidecar.measurement.warmupMs,
      database_bytes: sidecar.measurement.databaseBytes,
      runs: sidecar.measurement.runs,
      notes: {
        start_ms: 'desde spawn hasta storage_state phase=ready; base cifrada reutilizada tras el calentamiento',
      },
    };
  }
  result.measurements = measurements;
  const text = `${JSON.stringify(result, null, 2)}\n`;
  if (cli.out) {
    mkdirSync(dirname(resolve(cli.out)), { recursive: true });
    writeFileSync(cli.out, text);
    log(`JSON escrito en ${cli.out}`);
  }
  process.stdout.write(text);
}

main().catch((error: unknown) => {
  process.stderr.write(`[perf] ERROR: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
