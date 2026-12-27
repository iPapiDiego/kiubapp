import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileModule } from 'svelte/compiler';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const url = (path: string): string => pathToFileURL(resolve(ROOT, path)).href;
const CLIENT = url('node_modules/svelte/src/internal/client/index.js');
const SVELTE = url('node_modules/svelte/src/index-client.js');

export interface Mounted<P> {
  set(props: P): void;
  read(): unknown;
  stop(): void;
}

/**
 * Compila el <script> real de un componente: las props pasan a una señal y
 * onMount/onDestroy a efectos, como en Svelte. `expose` es la variable que se
 * quiere leer y `stubs` sustituye módulos por su especificador.
 */
export async function compileComponent<P>(
  component: string,
  expose: string,
  stubs: Record<string, string> = {},
): Promise<(props: P) => Mounted<P>> {
  const source = readFileSync(resolve(ROOT, component), 'utf8');
  let script = source.match(/<script lang="ts">([\s\S]*?)<\/script>/)![1]!;
  const imports: string[] = [];
  script = script.replace(/^\s*import\s+(type\s+)?([\s\S]*?)\s+from\s+'([^']+)';/gm, (_all, type, names, from) => {
    if (type) return '';
    if (from === 'svelte') return '';
    let target = stubs[from];
    if (!target) {
      const path = resolve(ROOT, dirname(component), from);
      target = pathToFileURL(/\.ts$/.test(path) ? path : `${path}.ts`).href;
    }
    imports.push(`import ${names} from ${JSON.stringify(target)};`);
    return '';
  });
  script = script.replace(/let\s*\{\s*([^}]*?)\s*\}\s*(?::[\s\S]*?)?=\s*\$props\(\);/, (_all, names: string) =>
    names.split(',').map((name) => name.trim()).filter(Boolean)
      .map((name) => `const ${name} = $derived(__props.${name});`).join('\n'));
  const module = `
${imports.join('\n')}
import { untrack, tick, flushSync } from 'svelte';
const onMount = (fn) => { $effect(() => untrack(fn)); };
const onDestroy = (fn) => { $effect(() => fn); };
export function mount(initial) {
  let __props = $state.raw(initial);
  let __read;
  const stop = $effect.root(() => {
${script}
    __read = () => ${expose};
  });
  flushSync();
  return { set(next) { __props = next; flushSync(); }, read: () => __read(), stop() { stop(); flushSync(); } };
}`;
  const js = compileModule(new Bun.Transpiler({ loader: 'ts' }).transformSync(module), {
    filename: 'harness.svelte.js', generate: 'client',
  }).js.code
    .replace(/(['"])svelte\/internal\/client\1/g, JSON.stringify(CLIENT))
    .replace(/(['"])svelte\1/g, JSON.stringify(SVELTE));
  const loaded = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
  return loaded.mount;
}

/** Deja correr promesas y efectos pendientes sin esperar tiempo real. */
export async function settle(): Promise<void> {
  const { flushSync } = await import(SVELTE);
  for (let i = 0; i < 30; i++) await Promise.resolve();
  flushSync();
  for (let i = 0; i < 30; i++) await Promise.resolve();
}
