/**
 * Componentes reales en Chrome headless con perfil temporal y sidecar simulado.
 * No se ejecuta por defecto (compila la app y necesita Chrome):
 *   BROWSER_TESTS=1 bun test tests/integration/section-saver.browser.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../..');
const CHROME = [
  process.env.CHROME_BIN,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((path) => path && existsSync(path));
const enabled = process.env.BROWSER_TESTS === '1' && Boolean(CHROME);

/** Se inyecta antes de la app: sidecar falso, ventana «ocultable» y reloj del ahorro a mano. */
function mockTauri(data: Record<string, unknown[]>): void {
  const w = window as unknown as Record<string, any>;
  let next = 1;
  const listeners: Record<string, number[]> = {};
  w.__fail = {};
  w.__emit = (event: string, payload: unknown) =>
    (listeners[event] ?? []).forEach((id) => w['_' + id]?.({ event, id, payload }));
  let visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { get: () => visibility });
  const realTimeout = window.setTimeout.bind(window);
  let saverTimer: (() => void) | null = null;
  w.setTimeout = (run: () => void, ms?: number, ...args: unknown[]) => {
    if (ms && ms > 170_000 && ms <= 180_000) { saverTimer = run; return 0; }
    return realTimeout(run, ms, ...args);
  };
  const visible = (state: string) => { visibility = state; document.dispatchEvent(new Event('visibilitychange')); };
  w.__save = () => { visible('hidden'); saverTimer?.(); };
  w.__back = () => visible('visible');
  const lock = (locked: boolean) => ({ enabled: true, locked, timeoutMinutes: 5, retryAfterSeconds: 0 });
  w.__lock = (locked: boolean) => w.__emit('app-lock-changed', lock(locked));
  const answer = (cmd: string): unknown => {
    if (cmd === 'lock_status') return lock(false);
    if (cmd === 'wa_status') return { state: 'connected', history: 'complete' };
    if (cmd === 'wa_chats_list') return { chats: data.chats, next_cursor: null };
    if (cmd === 'wa_statuses_list') return structuredClone(data.statuses);
    if (cmd === 'wa_communities_list') return structuredClone(data.communities);
    if (cmd === 'wa_calls_list') return structuredClone(data.calls);
    if (cmd === 'wa_profile_get') return structuredClone(data.profile);
    if (cmd === 'wa_gallery_list' || cmd === 'wa_starred_list') return { items: [], next_before: null };
    if (cmd === 'wa_message_thumb' || cmd.startsWith('wa_chat_avatar')) return { png: null };
    return {};
  };
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  w.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback(callback: unknown) { const id = next++; w['_' + id] = callback; return id; },
    unregisterCallback() {},
    convertFileSrc: (source: string) => source,
    invoke(cmd: string, args: { event: string; handler: number }) {
      if (cmd === 'plugin:event|listen') { (listeners[args.event] ||= []).push(args.handler); return Promise.resolve(args.handler); }
      if (cmd.startsWith('plugin:')) return Promise.resolve(null);
      return new Promise((resolve, reject) => realTimeout(() => {
        if (w.__fail[cmd] > 0) { w.__fail[cmd] -= 1; reject('sidecar_unavailable'); } else resolve(answer(cmd));
      }, 40));
    },
  };
}

const cleanup: (() => unknown)[] = [];
let run: <T = unknown>(expression: string) => Promise<T>;
let reload: () => Promise<void>;

async function startBrowser(): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), 'wa-sections-'));
  cleanup.push(() => rmSync(work, { recursive: true, force: true }));
  const build = Bun.spawnSync(['bunx', '--bun', 'astro', 'build', '--outDir', join(work, 'dist')], { cwd: ROOT });
  if (build.exitCode !== 0) throw new Error('astro build falló');
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      const file = Bun.file(join(work, 'dist', path.endsWith('/') ? path + 'index.html' : path));
      return (await file.exists()) ? new Response(file) : new Response('', { status: 404 });
    },
  });
  cleanup.push(() => server.stop(true));
  const profile = join(work, 'chrome');
  const chrome = Bun.spawn([CHROME!, '--headless=new', '--remote-debugging-port=0', '--use-mock-keychain',
    '--no-first-run', '--user-data-dir=' + profile, 'about:blank'], { stdout: 'ignore', stderr: 'ignore' });
  cleanup.push(async () => { chrome.kill(); await chrome.exited; });
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const targets = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()) as
    { type: string; webSocketDebuggerUrl: string }[];
  const socket = new WebSocket(targets.find((t) => t.type === 'page')!.webSocketDebuggerUrl);
  await new Promise((resolve) => { socket.onopen = resolve; });
  cleanup.push(() => socket.close());
  let id = 0;
  const pending = new Map<number, (value: any) => void>();
  socket.onmessage = (event) => { const m = JSON.parse(String(event.data)); pending.get(m.id)?.(m); };
  const send = (method: string, params: object = {}) => new Promise<any>((resolve) => {
    pending.set(++id, resolve);
    socket.send(JSON.stringify({ id, method, params }));
  });
  const fixture = (name: string) => JSON.parse(readFileSync(join(ROOT, 'tests/fixtures', name), 'utf8'));
  const data = {
    chats: fixture('chats.json'), statuses: fixture('f5-statuses.json'), calls: fixture('f5-calls.json'),
    communities: fixture('f5-communities.json'), profile: fixture('f5-profile.json'),
  };
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${mockTauri})(${JSON.stringify(data)})` });
  run = async (expression) => {
    const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (reply.result.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description);
    return reply.result.result.value;
  };
  reload = async () => {
    await send('Page.navigate', { url: `http://127.0.0.1:${server.port}/` });
    await Bun.sleep(1200);
  };
}

const settle = () => Bun.sleep(400);
const click = (selector: string) => run(`document.querySelector('${selector}').click()`);
const go = async (section: string) => { await click(`[data-section="${section}"]`); await settle(); };
const text = (selector: string) => run<string>(`document.querySelector('${selector}').textContent`);
const value = (selector: string) => run<string>(`document.querySelector('${selector}')?.value ?? null`);
const type = (selector: string, content: string) => run(`(() => { const el = document.querySelector('${selector}');
  el.value = '${content}'; el.dispatchEvent(new Event('input', { bubbles: true })); })()`);
const hideAndReturn = async () => { await run('__save()'); await settle(); await run('__back()'); await settle(); };

describe.skipIf(!enabled)('ahorro y bloqueo con los componentes reales', () => {
  beforeAll(startBrowser, 60_000);
  afterAll(async () => { for (const step of cleanup.reverse()) await step(); });

  test('el borrador de una respuesta a un estado sobrevive al ahorro', async () => {
    await reload();
    await go('status');
    await run(`[...document.querySelectorAll('#status-view button')].find((b) => b.textContent.includes('Sofía')).click()`);
    await settle();
    await type('#status-view input[aria-label^="Responder"]', 'a medias');
    await go('chats');
    await hideAndReturn();
    await go('status');
    expect(await value('#status-view input[aria-label^="Responder"]')).toBe('a medias');
  }, 30_000);

  test('la edición del perfil sobrevive al ahorro, también bajo Ajustes', async () => {
    await reload();
    for (const away of ['chats', 'settings']) {
      await go('profile');
      if (!(await value('#profile-name-input'))) await click('[aria-label="Editar nombre"]');
      await settle();
      await type('#profile-name-input', 'Borrador');
      await go(away);
      await hideAndReturn();
      await go('profile');
      expect(await value('#profile-name-input')).toBe('Borrador');
    }
  }, 30_000);

  test('la llamada entrante y la búsqueda siguen tras el ahorro', async () => {
    await reload();
    await go('calls');
    await type('#calls-view input[aria-label^="Buscar"]', 'a');
    await go('chats');
    await hideAndReturn();
    await go('calls');
    expect(await value('#calls-view input[aria-label^="Buscar"]')).toBe('a');
    await run(`__emit('wa://call-incoming', { call_id: 'c1', chat_jid: '34600000001@s.whatsapp.net', name: 'Entrante', kind: 'voice', muted: false })`);
    await go('chats');
    await hideAndReturn();
    await go('calls');
    expect(await value('#calls-view input[aria-label^="Buscar"]')).toBe('a');
    expect(await text('[role="alertdialog"]')).toContain('Entrante');
  }, 30_000);

  test('bloquear lo vacía todo y al desbloquear se recarga', async () => {
    const views = ['#status-view', '#calls-view', '#communities-pane', '#profile-view'];
    for (const hiddenWhileLocked of [false, true]) {
      await reload();
      await go('chats');
      await run('__lock(true)');
      await settle();
      for (const view of views) expect(await text(view)).not.toMatch(/Sofía|Costa Brava/);
      if (hiddenWhileLocked) await hideAndReturn();
      await run('__lock(false)');
      await settle();
      for (const [section, view] of [['status', '#status-view'], ['calls', '#calls-view'],
        ['communities', '#communities-pane'], ['profile', '#profile-view']] as const) {
        await go(section);
        expect(await text(view)).not.toContain('Cargando');
      }
    }
  }, 60_000);

  test('si falla la lectura de la llamada entrante, la lista se recupera', async () => {
    await reload();
    await run('__lock(true)');
    await settle();
    await run('__fail.wa_calls_list = 0; __lock(false)');
    // La llamada llega con la carga inicial aún en vuelo y su propia lectura falla.
    await run(`new Promise((done) => setTimeout(() => {
      __fail.wa_calls_list = 2;
      __emit('wa://call-incoming', { chat_jid: 'x@s.whatsapp.net', name: 'Entrante', kind: 'voice' });
      done();
    }, 5))`);
    await Bun.sleep(2000);
    await go('calls');
    expect(await text('#calls-view')).not.toContain('Cargando');
    expect(await text('#calls-view')).toContain('Sofía');
  }, 30_000);
});
