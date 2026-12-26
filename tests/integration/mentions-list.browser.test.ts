/**
 * Mide en Chrome headless que cada opción de la lista de menciones quepa en su fila
 * (scrollHeight <= clientHeight, sin solape entre filas ni contenido fuera de la fila),
 * con texto normal y muy grande.
 *   BROWSER_TESTS=1 bun test tests/integration/mentions-list.browser.test.ts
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

const cleanup: (() => unknown)[] = [];
let run: <T = unknown>(expression: string) => Promise<T>;
let navigate: () => Promise<void>;

async function startBrowser(): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), 'wa-mentions-'));
  cleanup.push(() => rmSync(work, { recursive: true, force: true }));
  const outDir = join(work, 'dist');
  const build = Bun.spawnSync(['bunx', '--bun', 'astro', 'build', '--outDir', outDir], { cwd: ROOT });
  if (build.exitCode !== 0) throw new Error('astro build falló');
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      const file = Bun.file(join(outDir, path.endsWith('/') ? path + 'index.html' : path));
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
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 600, deviceScaleFactor: 1, mobile: false });
  run = async (expression) => {
    const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (reply.result?.exceptionDetails) {
      throw new Error(reply.result.exceptionDetails.exception?.description ?? 'evaluate falló');
    }
    return reply.result?.result?.value;
  };
  navigate = async () => {
    await send('Page.navigate', { url: `http://127.0.0.1:${server.port}/` });
    await Bun.sleep(1800);
  };
}

async function waitFor(expression: string, timeout = 6000): Promise<void> {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (await run<boolean>(`!!(${expression})`)) return;
    await Bun.sleep(100);
  }
  throw new Error(`timeout esperando: ${expression}`);
}

async function openMentionList(): Promise<void> {
  await waitFor(`[...document.querySelectorAll('button.chat-row')].some((e) => e.textContent.includes('Familia'))`);
  await run(`[...document.querySelectorAll('button.chat-row')].find((e) => e.textContent.includes('Familia')).click()`);
  await waitFor(`document.querySelector('textarea[aria-label="Escribe un mensaje"]')`);
  await Bun.sleep(800);
  await run(`(() => {
    const ta = document.querySelector('textarea[aria-label="Escribe un mensaje"]');
    const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    ta.focus(); set.call(ta, '@'); ta.setSelectionRange(1, 1);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  })()`);
  await waitFor(`document.querySelector('[role="listbox"][aria-label="Miembros del grupo"]')`);
  await Bun.sleep(300);
}

interface RowMeasure {
  title: string | null;
  top: number;
  bottom: number;
  height: number;
  clientHeight: number;
  scrollHeight: number;
  contained: boolean;
}
interface ListMeasure {
  rows: RowMeasure[];
  overlap: number;
  fontSize: string;
}

function measureRows(): Promise<ListMeasure> {
  return run<ListMeasure>(`(() => {
    const list = document.querySelector('[role="listbox"][aria-label="Miembros del grupo"]');
    if (!list) return null;
    const rows = [...list.querySelectorAll('[role="option"]')].map((option) => {
      const rect = option.getBoundingClientRect();
      const contained = [...option.children].every((child) => {
        const box = child.getBoundingClientRect();
        return box.top >= rect.top - 0.5 && box.bottom <= rect.bottom + 0.5
          && box.left >= rect.left - 0.5 && box.right <= rect.right + 0.5;
      });
      return {
        title: option.getAttribute('title'), top: rect.top, bottom: rect.bottom, height: rect.height,
        clientHeight: option.clientHeight, scrollHeight: option.scrollHeight, contained,
      };
    });
    let overlap = 0;
    for (let i = 0; i + 1 < rows.length; i++) {
      overlap = Math.max(overlap, rows[i].bottom - rows[i + 1].top);
    }
    const name = list.querySelector('span[dir="auto"]');
    return {
      rows, overlap,
      fontSize: name ? getComputedStyle(name).fontSize : '',
    };
  })()`);
}

function expectRowsFit(measure: ListMeasure | null, label: string): void {
  expect(measure, label).not.toBeNull();
  const result = measure!;
  expect(result.rows.length, `${label}: opciones`).toBeGreaterThanOrEqual(1);
  expect(result.overlap, `${label}: filas solapadas`).toBeLessThanOrEqual(0.5);
  for (const row of result.rows) {
    expect(row.scrollHeight, `${label}: scrollHeight de ${row.title}`)
      .toBeLessThanOrEqual(row.clientHeight + 0.5);
    expect(row.contained, `${label}: contenido fuera de la fila de ${row.title}`).toBe(true);
  }
}

describe.skipIf(!enabled)('opciones de menciones medidas en Chrome headless', () => {
  beforeAll(startBrowser, 60_000);
  afterAll(async () => { for (const step of cleanup.reverse()) await step(); });

  test('cada opción cabe en su fila con texto normal y muy grande', async () => {
    await navigate();
    await openMentionList();
    const normal = await measureRows();
    expect(normal?.fontSize, 'texto normal').toBe('14px');
    expectRowsFit(normal, 'texto normal');

    await run(`(() => {
      document.documentElement.setAttribute('data-text-scale', 'xlarge');
      const style = document.createElement('style');
      style.textContent = '[role="listbox"][aria-label="Miembros del grupo"] {'
        + ' --text-body-md: 22px; --text-body-md--line-height: 30px;'
        + ' --text-body-sm: 17px; --text-body-sm--line-height: 24px;'
        + ' --text-label-md: 18px; --text-label-md--line-height: 24px; }';
      document.head.appendChild(style);
      return true;
    })()`);
    await Bun.sleep(300);
    const huge = await measureRows();
    expect(huge?.fontSize, 'texto muy grande').toBe('22px');
    expectRowsFit(huge, 'texto muy grande');
  }, 30_000);
});
