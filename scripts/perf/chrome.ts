/** Lanzador de Chrome sin ventana y cliente mínimo del protocolo DevTools. */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export interface ChromeProcess {
  child: ChildProcess;
  profileDir: string;
  page: Cdp;
  close(): Promise<void>;
}

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
}

/** Conexión a un destino de página de Chrome por WebSocket. */
export class Cdp {
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Map<string, ((params: unknown) => void)[]>();
  private nextId = 1;

  constructor(private readonly ws: WebSocket) {
    ws.addEventListener('message', (event) => {
      const message = JSON.parse(String(event.data)) as {
        id?: number;
        method?: string;
        params?: unknown;
        result?: unknown;
        error?: { message?: string };
      };
      if (typeof message.id === 'number') {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message ?? 'CDP error'));
        else pending.resolve(message.result);
        return;
      }
      if (message.method) {
        for (const listener of this.listeners.get(message.method) ?? []) listener(message.params);
      }
    });
  }

  on(method: string, listener: (params: unknown) => void): void {
    const list = this.listeners.get(method) ?? [];
    list.push(listener);
    this.listeners.set(method, list);
  }

  send<T = unknown>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (value) => resolve(value as T), reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<T>(expression: string, awaitPromise = false): Promise<T> {
    const result = await this.send<{
      result?: { value?: T };
      exceptionDetails?: { text?: string; exception?: { description?: string } };
    }>('Runtime.evaluate', {
      expression,
      awaitPromise,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description ??
          result.exceptionDetails.text ??
          'Error al evaluar en la página',
      );
    }
    return result.result?.value as T;
  }

  close(): void {
    this.ws.close();
  }
}

function findChrome(): string {
  const env = process.env.CHROME_PATH;
  if (env && existsSync(env)) return env;
  const candidates = [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  for (const candidate of candidates) if (existsSync(candidate)) return candidate;
  for (const name of ['google-chrome', 'chromium', 'chromium-browser']) {
    const found = Bun.which(name);
    if (found) return found;
  }
  throw new Error('No se encontró Chrome/Chromium (define CHROME_PATH para la medición de interfaz)');
}

async function waitForDebuggerUrl(child: ChildProcess): Promise<string> {
  const stderr = child.stderr;
  if (!stderr) throw new Error('Chrome no expuso stderr');
  return await new Promise<string>((resolve, reject) => {
    let buffer = '';
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Chrome no abrió DevTools a tiempo: ${buffer.slice(-400)}`));
    }, 15_000);
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString('utf8');
      const match = buffer.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (match?.[1]) {
        cleanup();
        resolve(match[1]);
      }
    };
    const onExit = (code: number | null) => {
      cleanup();
      reject(new Error(`Chrome terminó antes de abrir DevTools (código ${code}): ${buffer.slice(-400)}`));
    };
    const cleanup = () => {
      clearTimeout(timer);
      stderr.off('data', onData);
      child.off('exit', onExit);
    };
    stderr.on('data', onData);
    child.on('exit', onExit);
    stderr.resume();
  });
}

/** Arranca Chrome headless con un perfil temporal y conecta a su página inicial. */
export async function launchChrome(tmpRoot: string): Promise<ChromeProcess> {
  const chrome = findChrome();
  const profileDir = mkdtempSync(join(tmpRoot, 'chrome-'));
  const args = [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--hide-scrollbars',
    '--mute-audio',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--disable-translate',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--disable-features=Translate,BackForwardCache,MediaRouter',
    '--enable-precise-memory-info',
    '--force-device-scale-factor=1',
    '--window-size=1200,800',
    `--user-data-dir=${profileDir}`,
    '--remote-debugging-port=0',
    'about:blank',
  ];
  const child = spawn(chrome, args, { stdio: ['ignore', 'ignore', 'pipe'], env: process.env });
  const stderr = child.stderr;
  let browserWs: string;
  try {
    browserWs = await waitForDebuggerUrl(child);
  } catch (error) {
    child.kill('SIGKILL');
    rmSync(profileDir, { recursive: true, force: true });
    throw error;
  }
  // Seguir drenando stderr evita bloquear el proceso y conserva el diagnóstico.
  let tail = '';
  stderr?.on('data', (chunk: Buffer) => {
    tail = (tail + chunk.toString('utf8')).slice(-4000);
  });
  const endpoint = new URL(browserWs);
  const list = (await fetch(`http://${endpoint.host}/json/list`).then((response) => response.json())) as Array<{
    type: string;
    webSocketDebuggerUrl?: string;
  }>;
  const pageTarget = list.find((target) => target.type === 'page' && target.webSocketDebuggerUrl);
  if (!pageTarget?.webSocketDebuggerUrl) {
    child.kill('SIGKILL');
    rmSync(profileDir, { recursive: true, force: true });
    throw new Error('Chrome no creó un destino de página');
  }
  const page = await new Promise<Cdp>((resolve, reject) => {
    const ws = new WebSocket(pageTarget.webSocketDebuggerUrl!);
    ws.addEventListener('open', () => resolve(new Cdp(ws)), { once: true });
    ws.addEventListener('error', () => reject(new Error('No se pudo conectar al WebSocket de Chrome')), {
      once: true,
    });
  });
  return {
    child,
    profileDir,
    page,
    async close() {
      try {
        page.close();
      } catch {
        // Sin conexión que cerrar.
      }
      child.kill('SIGTERM');
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolve();
        }, 2000);
        child.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
      });
      rmSync(profileDir, { recursive: true, force: true });
      void tail;
    },
  };
}

/** Sirve `dist` en loopback y devuelve la URL de la portada. */
export function serveFrontend(dist: string): { origin: string; stop(): void } {
  const root = dist.replace(/\/$/, '');
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      let name = decodeURIComponent(url.pathname);
      if (name === '/' || name === '') name = '/index.html';
      const target = `${root}${name}`;
      if (!target.startsWith(`${root}/`) || name.includes('\0')) return new Response('not found', { status: 404 });
      const file = Bun.file(target);
      if (!(await file.exists())) return new Response('not found', { status: 404 });
      return new Response(file);
    },
  });
  return { origin: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

export function makeTempDir(template: string): string {
  return mkdtempSync(template);
}
