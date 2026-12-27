/**
 * Montaje de componentes reales para los pasos 3 y 4 de 3e. Compila el <script>
 * y evalúa los atributos de la plantilla (props, manejadores y condiciones
 * {#if}) sin DOM. Los únicos dobles son el límite con Tauri (invoke/listen) y un
 * DOM mínimo: no depende de nombres internos, solo de las props públicas.
 */
import { mock } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { compileModule, parse } from 'svelte/compiler';

export const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const url = (path: string): string => pathToFileURL(resolve(ROOT, path)).href;
const CLIENT = url('node_modules/svelte/src/internal/client/index.js');
const SVELTE = url('node_modules/svelte/src/index-client.js');

// Los interruptores reales nacen apagados/activables; estas pruebas los encienden.
const splitMode = process.env.KIUB_SPLIT_TEST_MODE ?? 'on';
mock.module(url('src/scripts/split-flags.ts'), () => ({
  SPLIT_ENABLED: splitMode !== 'off',
  SPLIT_WRITE: splitMode !== 'readonly',
}));

Bun.plugin({ name: 'svelte-runes-ui', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });

/* ---------- límite Tauri ---------- */
export interface Invocation { cmd: string; args: any }
export const invokes: Invocation[] = [];
const events = new Map<string, Set<(e: { payload: unknown }) => void>>();
export const messagesByChat = new Map<string, any[]>();
/** Respuestas propias por comando (se limpian en `reset` de panes.ts). */
export const invokeOverrides = new Map<string, (args: any) => unknown>();
export function overrideInvoke(cmd: string, handler: ((args: any) => unknown) | null): void {
  if (handler) invokeOverrides.set(cmd, handler);
  else invokeOverrides.delete(cmd);
}
export const msg = (id: string, jid: string, extra: Record<string, unknown> = {}): any => ({
  id, chat_jid: jid, sender_jid: 'otro@s.whatsapp.net', sender_name: 'Otro', from_me: false, timestamp: 1,
  kind: 'text', text: id, caption: null, media: null, quoted: null, reactions: [], status: null,
  edited: false, starred: false, ...extra,
});
async function invoke(cmd: string, args: any = {}): Promise<any> {
  invokes.push({ cmd, args });
  const override = invokeOverrides.get(cmd);
  if (override) return await override(args);
  const jid = args?.params?.chat_jid ?? args?.chatJid;
  if (cmd === 'wa_messages_list') return { messages: messagesByChat.get(jid) ?? [msg('m-' + jid, jid)], next_before: null, pinned: null };
  if (cmd === 'wa_send_text') return { message: msg('sent', jid, { from_me: true, status: 'sent' }) };
  if (cmd.startsWith('wa_voice_')) return { state: cmd === 'wa_voice_start' ? 'recording' : 'idle', elapsed_ms: 2000, level: 0, message: msg('voz', 'a', { from_me: true }) };
  if (cmd === 'wa_media_open') return { url: 'blob:x', mime: 'audio/ogg', size: 1 };
  if (cmd === 'wa_paste_attachment') return { files: [], rejected: [], selected: 0 };
  if (cmd === 'wa_chats_list') return { chats: [], next_cursor: null };
  if (cmd === 'wa_statuses_list' || cmd === 'wa_quick_replies_list') return [];
  if (cmd === 'wa_status') return { state: 'connected' };
  if (/chat_info|group_info/.test(cmd)) return { jid, group: { participants: [{ jid: 'p@s.whatsapp.net', name: 'Persona' }] } };
  if (/call/.test(cmd)) return [];
  return null;
}
mock.module('@tauri-apps/api/core', () => ({ invoke, convertFileSrc: (p: string) => p, isTauri: () => true, Channel: class {}, Resource: class {}, transformCallback: () => 0 }));
mock.module('@tauri-apps/api/event', () => ({
  listen: async (name: string, fn: (e: { payload: unknown }) => void) => {
    const set = events.get(name) ?? new Set(); events.set(name, set.add(fn));
    return () => { set.delete(fn); };
  },
  once: async () => () => {}, emit: async () => {},
}));
export const emit = (name: string, payload: unknown): void => { for (const fn of [...(events.get(name) ?? [])]) fn({ payload }); };
/** Cuántos oyentes hay registrados por evento (pruebas de un solo oyente global). */
export const listenerCount = (name: string): number => events.get(name)?.size ?? 0;
export const sent = (cmd: string): Invocation[] => invokes.filter((i) => i.cmd === cmd);
export const last = (cmd: string): any => sent(cmd).at(-1)?.args;

/* ---------- DOM mínimo ---------- */
export interface FakeElement { [key: string]: any }
export const roots: FakeElement[] = [];
/* Con prototipo propio, $state no los envuelve en un proxy (como a un nodo real). */
class FakeNode { [key: string]: any }
export function element(extra: Record<string, unknown> = {}): FakeElement {
  const el: FakeElement = Object.assign(new FakeNode(), {
    hidden: false, isConnected: true, scrollHeight: 100, scrollTop: 0, clientHeight: 100, value: '',
    selectionStart: 0, selectionEnd: 0, style: {}, dataset: {}, focusCalls: 0,
    focus() { el.focusCalls += 1; (document as any).activeElement = el; }, blur() {},
    setSelectionRange() {}, select() {}, scrollTo() {}, scrollIntoView() {}, setAttribute() {}, removeAttribute() {},
    getAttribute: () => null, hasAttribute: () => false, addEventListener() {}, removeEventListener() {},
    getClientRects: () => [1], getBoundingClientRect: () => ({ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }),
    querySelector: () => null, querySelectorAll: () => [], closest: () => null, contains: (o: unknown) => o === el,
    matches: (s: string) => /textarea|input/.test(s) && el.editable === true,
    ...extra,
  });
  return el;
}
export const emptyConversation = element();
const win: any = new EventTarget();
const doc: any = new EventTarget();
Object.assign(doc, {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } }, body: element({ appendChild() {} }),
  visibilityState: 'visible', hidden: false, activeElement: null, hasFocus: () => true,
  getElementById: () => null, querySelectorAll: () => [], createElement: () => element(),
  elementFromPoint: (x: number) => roots.find((r) => { const b = r.getBoundingClientRect(); return x >= b.left && x < b.right; }) ?? null,
  querySelector: (s: string) => {
    if (s === '#empty-conversation') return emptyConversation;
    if (s.startsWith('#conversation-slot')) return roots[0]?.querySelector('[role="log"]') ?? null;
    return null;
  },
});
/* Deshacer envío apagado: los envíos llegan al IPC en el acto. */
const storage = new Map<string, string>([['undo-send', 'off']]);
export const audios: FakeAudio[] = [];
export class FakeAudio { src = ''; currentTime = 0; duration = 10; playbackRate = 1; onended: any = null; onerror: any = null; constructor() { audios.push(this); } async play() {} pause() {} }
Object.assign(win, { __TAURI_INTERNALS__: {}, innerWidth: 1400, innerHeight: 900, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) });
Object.assign(globalThis, {
  window: win, document: doc, HTMLElement: class {}, Element: class {}, Audio: FakeAudio,
  IntersectionObserver: class { observe() {} disconnect() {} },
  requestAnimationFrame: (f: () => void) => setTimeout(f, 0), cancelAnimationFrame: (id: any) => clearTimeout(id),
  localStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => { storage.set(k, v); }, removeItem: (k: string) => { storage.delete(k); } },
});
export function setPlatform(value: 'macos' | 'linux'): void {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: value === 'macos'
    ? { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', platform: 'MacIntel' }
    : { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)', platform: 'Linux x86_64' } });
}
setPlatform('macos');

/* ---------- compilación ---------- */
export interface Node { tag: string; names: string[]; rendered(): boolean; get(name: string): any }
export interface Mounted { nodes: Node[]; root: FakeElement | null; find(tag: string): Node[]; shown(tag: string): Node[]; props(tag: string): any; stop(): void }

const DUMMY = 'data:text/javascript,export default function Dummy(){}';

function collect(source: string) {
  const ast: any = parse(source, { modern: true });
  const nodes: { tag: string; cond: string; attrs: [string, string][]; bind: string | null }[] = [];
  const code = (e: any): string => source.slice(e.start, e.end);
  const visit = (node: any, cond: string): void => {
    if (!node) return;
    if (node.type === 'Fragment') return node.nodes.forEach((n: any) => visit(n, cond));
    if (node.type === 'IfBlock') {
      const test = code(node.test);
      visit(node.consequent, cond + ' && (' + test + ')');
      return visit(node.alternate, cond + ' && !(' + test + ')');
    }
    if (node.type === 'KeyBlock') return visit(node.fragment, cond);
    if (!node.fragment) return;
    const attrs: [string, string][] = [];
    let bind: string | null = null;
    for (const a of node.attributes ?? []) {
      if (a.type === 'BindDirective' && a.name === 'this' && a.expression.type === 'Identifier') bind = a.expression.name;
      if (a.type !== 'Attribute') continue;
      const v = a.value;
      if (v === true) attrs.push([a.name, 'true']);
      else if (!Array.isArray(v)) attrs.push([a.name, code(v.expression)]);
      else attrs.push([a.name, v.map((p: any) => p.type === 'Text' ? JSON.stringify(p.data) : 'String(' + code(p.expression) + ')').join(' + ') || "''"]);
    }
    nodes.push({ tag: node.name, cond, attrs, bind });
    visit(node.fragment, cond);
  };
  visit(ast.fragment, 'true');
  return nodes;
}

function propsCode(script: string): string {
  return script.replace(/let\s*\{\s*([^}]*?)\s*\}\s*(?::[\s\S]*?)?=\s*\$props\(\);/, (_all, body: string) =>
    body.split(',').map((entry) => entry.trim()).filter(Boolean).map((entry) => {
      const [name, ...rest] = entry.split('=').map((p) => p.trim());
      const fallback = rest.join('=');
      return fallback ? `const ${name} = $derived(__props.${name} !== undefined ? __props.${name} : ${fallback});`
        : `const ${name} = $derived(__props.${name});`;
    }).join('\n'));
}

let seq = 0;
export async function mount(component: string, initial: Record<string, unknown> = {}, opts: { binds?: Record<string, FakeElement>; isPanel?: boolean } = {}): Promise<Mounted> {
  const source = readFileSync(resolve(ROOT, component), 'utf8');
  const imports: string[] = [];
  let script = source.match(/<script lang="ts">([\s\S]*?)<\/script>/)![1]!;
  script = script.replace(/^\s*import\s+(type\s+)?([\s\S]*?)\s+from\s+'([^']+)';/gm, (_all, type, names, from) => {
    if (type || from === 'svelte') return '';
    let target = from;
    if (from.startsWith('.')) {
      const path = resolve(ROOT, dirname(component), from);
      if (from.endsWith('.svelte') && existsSync(path)) target = DUMMY;
      else target = pathToFileURL(existsSync(path + '.ts') ? path + '.ts' : path).href;
    }
    imports.push(`import ${names} from ${JSON.stringify(target)};`);
    return '';
  });
  const nodes = collect(source);
  const fakes: Record<string, FakeElement> = {};
  let root: FakeElement | null = null;
  const binds: string[] = [];
  for (const node of nodes) {
    if (!node.bind) continue;
    const given = opts.binds?.[node.bind];
    fakes[node.bind] = given ?? element();
    binds.push(`${node.bind} = __fakes[${JSON.stringify(node.bind)}];`);
  }
  if (opts.isPanel) {
    const side = roots.length;
    const log = element({ scrollHeight: 1000, clientHeight: 500, scrollTop: 500 });
    const first = nodes[0]!;
    root = first.bind ? fakes[first.bind]! : element();
    const left = 340 + side * 500;
    Object.assign(root, {
      log,
      getBoundingClientRect: () => ({ left, right: left + 500, top: 0, bottom: 900, width: 500, height: 900 }),
      querySelector: (s: string) => (s.includes('role="log"') || s.includes("role='log'") || s.includes('role=log') ? log : null),
    });
    // Cualquier bind:this del panel responde por el registro de su propio panel.
    for (const fake of Object.values(fakes)) if (fake !== root) Object.assign(fake, { querySelector: root.querySelector });
    roots.push(root);
  }
  const table = nodes.map((node) => `{ tag: ${JSON.stringify(node.tag)}, names: ${JSON.stringify(node.attrs.map((a) => a[0]))},
    rendered: () => !!(${node.cond}),
    get: (__n) => { switch (__n) { ${node.attrs.map(([n, e]) => `case ${JSON.stringify(n)}: return (${e});`).join(' ')} } return undefined; } }`);
  const module = `
${imports.join('\n')}
import { untrack, tick, flushSync } from ${JSON.stringify(SVELTE)};
const onMount = (fn) => { $effect(() => untrack(fn)); };
const onDestroy = (fn) => { $effect(() => fn); };
export function mount(initial, __fakes) {
  let __props = $state.raw(initial);
  let __nodes;
  const stop = $effect.root(() => {
${propsCode(script)}
    ${binds.join('\n')}
    __nodes = [${table.join(',\n')}];
  });
  flushSync();
  return { nodes: __nodes, stop() { stop(); flushSync(); } };
}`;
  const js = compileModule(new Bun.Transpiler({ loader: 'ts' }).transformSync(module), { filename: `ui-${seq++}.svelte.js`, generate: 'client' }).js.code
    .replace(/(['"])svelte\/internal\/client\1/g, JSON.stringify(CLIENT))
    .replace(/(['"])svelte\1/g, JSON.stringify(SVELTE));
  const loaded = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
  const done = loaded.mount(initial, fakes);
  const find = (tag: string): Node[] => done.nodes.filter((n: Node) => n.tag === tag);
  const shown = (tag: string): Node[] => find(tag).filter((n) => n.rendered());
  return {
    nodes: done.nodes, root, find, shown, stop: done.stop,
    /** Props del componente hijo tal como las recibe ahora; null si no se pinta. */
    props(tag: string): any {
      const node = shown(tag)[0];
      return node ? Object.fromEntries(node.names.map((n) => [n, node.get(n)])) : null;
    },
  };
}

export const wait = async (ms = 10): Promise<void> => {
  await new Promise((done) => setTimeout(done, ms));
  const { flushSync } = await import(SVELTE);
  flushSync();
};
