/** Ejecuta el script y los manejadores reales de StorageGateBackup.svelte sin DOM. */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compile, compileModule, parse } from 'svelte/compiler';
import { render } from 'svelte/server';
import type { BackupGateView } from '../../src/scripts/chat-backup';
import type { StorageGateView } from '../../src/scripts/storage-gate';
import type { ChatBackupStatus } from '../../src/types/chat-backup';
import type { WaStorageState } from '../../src/types/wa-storage';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (path: string): string => readFileSync(resolve(ROOT, path), 'utf8');
const url = (path: string): string => pathToFileURL(resolve(ROOT, path)).href;
const data = (js: string): string =>
  `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`;
const toJs = (source: string): string => new Bun.Transpiler({ loader: 'ts' }).transformSync(source);
const swap = (js: string, from: string, to: string): string =>
  js.replaceAll(`'${from}'`, JSON.stringify(to)).replaceAll(`"${from}"`, JSON.stringify(to));
const moduleUrl = (source: string, imports: Record<string, string> = {}): string => {
  let js = compileModule(toJs(source), { filename: 'backup.svelte.js', generate: 'client' }).js.code;
  for (const [from, to] of Object.entries(imports)) js = swap(js, from, to);
  return data(js);
};
/** Falla si el componente cambia la línea que el arnés sustituye. */
function patch(source: string, pattern: RegExp, next: string): string {
  if (!pattern.test(source)) throw new Error(`El arnés ya no encuentra ${pattern}`);
  return source.replace(pattern, () => next);
}

const COMPONENT = read('src/components/whatsapp/StorageGateBackup.svelte');
const SCRIPT = COMPONENT.match(/<script lang="ts">([\s\S]*?)<\/script>/)![1]!;
const IMPORTS = /^\s*import\s+(type\s+)?[\s\S]*?\s+from\s+'[^']+';/gm;

export interface BackupProps {
  view: StorageGateView;
  storage: WaStorageState;
  locked: boolean;
}

export interface FakeBackupApi {
  status(): Promise<ChatBackupStatus | null>;
  restore(): Promise<void>;
  skip(): Promise<void>;
}

export interface MountedBackup {
  gate(): BackupGateView;
  notice(): string | null;
  /** Ejecuta el `onclick` del botón tal como está en la plantilla. */
  click(button: 'restore' | 'skip' | 'close'): void;
  set(next: Partial<BackupProps>): void;
  stop(): void;
}

/** Devuelve el texto de cada `onclick` de la plantilla. */
function handlers(): Record<'restore' | 'skip' | 'close', string> {
  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    const record = node as Record<string, unknown>;
    if (record.type === 'Attribute' && record.name === 'onclick') {
      const tag = record.value as { expression: { start: number; end: number } };
      found.push(COMPONENT.slice(tag.expression.start, tag.expression.end));
    }
    for (const value of Object.values(record)) {
      if (Array.isArray(value)) value.forEach(walk);
      else walk(value);
    }
  };
  walk(parse(COMPONENT, { modern: true }).fragment);
  if (found.length !== 3) throw new Error(`Se esperaban 3 onclick y hay ${found.length}`);
  return { restore: found[0]!, skip: found[1]!, close: found[2]! };
}

type Mount = (
  props: BackupProps,
  refs: { restore: unknown; skip: unknown },
) => MountedBackup;

export async function loadBackupMount(): Promise<Mount> {
  const gateLogic = moduleUrl(read('src/scripts/storage-gate.ts'));
  const logic = moduleUrl(read('src/scripts/chat-backup.ts'), { './storage-gate': gateLogic });
  const api = data(
    ['status', 'restore', 'skip']
      .map((name) => {
        const fn = `waBackup${name[0]!.toUpperCase()}${name.slice(1)}`;
        return `export const ${fn} = () => globalThis.__backupApi.${name}();`;
      })
      .join('\n'),
  );
  let script = SCRIPT.replace(IMPORTS, '');
  script = patch(
    script,
    /let \{[\s\S]*?\}: Props = \$props\(\);/,
    `let __props = $state.raw(__init);
     const view = $derived(__props.view);
     const storage = $derived(__props.storage);
     const locked = $derived(__props.locked);`,
  );
  for (const name of ['restore', 'skip']) {
    script = patch(
      script,
      new RegExp(`let ${name}Button = \\$state<HTMLButtonElement \\| null>\\(null\\);`),
      `let ${name}Button = $state.raw(__refs.${name});`,
    );
  }
  const click = handlers();
  const source = `
import { createChatBackup, BACKUP_RESTORE_CONFIRMATION, BACKUP_SKIP_CONFIRMATION } from '__logic';
import { waBackupRestore, waBackupSkip, waBackupStatus } from '__api';
import { flushSync } from '__svelte';
export function mount(__init, __refs) {
  let __handle;
  const __stop = $effect.root(() => {
${script}
    const __click = { restore: ${click.restore}, skip: ${click.skip}, close: ${click.close} };
    __handle = {
      gate: () => { flushSync(); return backupGate; },
      notice: () => { flushSync(); return backupNotice; },
      click: (name) => { __click[name](); flushSync(); },
      set: (next) => { __props = { ...__props, ...next }; flushSync(); },
    };
  });
  flushSync();
  return { ...__handle, stop: () => { __stop(); flushSync(); } };
}`;
  const loaded = await import(
    moduleUrl(source, {
      __logic: logic,
      __api: api,
      __svelte: url('node_modules/svelte/src/index-client.js'),
    })
  );
  return loaded.mount as Mount;
}

/** HTML del componente real con un estado de botones y aviso fijados. */
export async function renderBackup(
  gate: BackupGateView,
  view: StorageGateView,
  notice: string | null = null,
): Promise<string> {
  const source = patch(
    COMPONENT,
    /let backupNotice = \$state<string \| null>\(null\);/,
    'let backupNotice = $state<string | null>(globalThis.__backupRender.notice);',
  );
  let js = compile(source, { filename: 'StorageGateBackup.svelte', generate: 'server' }).js.code;
  const logic = data(`
    export const BACKUP_RESTORE_CONFIRMATION = 'ayuda restaurar';
    export const BACKUP_SKIP_CONFIRMATION = 'ayuda abrir';
    export const createChatBackup = () => ({ gate: () => globalThis.__backupRender.gate });`);
  const api = data('export const waBackupRestore = 0, waBackupSkip = 0, waBackupStatus = 0;');
  js = swap(js, '../../scripts/chat-backup', logic);
  js = swap(js, '../../lib/tauri/chat-backup', api);
  js = swap(js, '../../scripts/portal', data('export const portalToShell = () => {};'));
  js = swap(js, 'svelte/internal/server', url('node_modules/svelte/src/internal/server/index.js'));
  (globalThis as Record<string, unknown>).__backupRender = { gate, notice };
  const component = (await import(data(`${js}\n// ${JSON.stringify({ gate, notice })}`))).default;
  return render(component, { props: { view } }).body;
}
