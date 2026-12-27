import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileModule } from 'svelte/compiler';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const url = (path: string): string => pathToFileURL(resolve(ROOT, path)).href;
const CLIENT = url('node_modules/svelte/src/internal/client/index.js');
const SVELTE_CLIENT = url('node_modules/svelte/src/index-client.js');

function dataUrl(source: string): string {
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
}

export interface CommandPaletteModules {
  createCommandPalette: typeof import('../../src/scripts/command-palette.svelte').createCommandPalette;
  collectChatCandidates: typeof import('../../src/scripts/command-palette.svelte').collectChatCandidates;
  registry: typeof import('../../src/scripts/command-registry');
  trigger: typeof import('../../src/scripts/command-palette-trigger');
  flushSync(): void;
}

let modulesPromise: Promise<CommandPaletteModules> | null = null;

/** Compila command-palette.svelte.ts con la reactividad real de Svelte en cliente. */
export function loadCommandPaletteModules(): Promise<CommandPaletteModules> {
  modulesPromise ??= (async () => {
    const source = readFileSync(resolve(ROOT, 'src/scripts/command-palette.svelte.ts'), 'utf8');
    const ts = new Bun.Transpiler({ loader: 'ts' }).transformSync(source);
    let js = compileModule(ts, {
      filename: 'command-palette.svelte.js',
      generate: 'client',
    }).js.code;
    const replacements: Record<string, string> = {
      'svelte/internal/client': CLIENT,
      svelte: SVELTE_CLIENT,
      './command-search': url('src/scripts/command-search.ts'),
      './command-registry': url('src/scripts/command-registry.ts'),
      './command-palette-trigger': url('src/scripts/command-palette-trigger.ts'),
      './chats-logic': url('src/scripts/chats-logic.ts'),
    };
    for (const [from, to] of Object.entries(replacements)) {
      js = js
        .replaceAll(`'${from}'`, JSON.stringify(to))
        .replaceAll(`"${from}"`, JSON.stringify(to));
    }
    const [compiled, registry, trigger, client] = await Promise.all([
      import(dataUrl(js)),
      import(url('src/scripts/command-registry.ts')),
      import(url('src/scripts/command-palette-trigger.ts')),
      import(SVELTE_CLIENT) as Promise<{ flushSync(): void }>,
    ]);
    return {
      createCommandPalette: compiled.createCommandPalette,
      collectChatCandidates: compiled.collectChatCandidates,
      registry,
      trigger,
      flushSync: client.flushSync,
    };
  })();
  return modulesPromise;
}
