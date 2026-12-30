/** Componentes reales con bridge falso; ejecutar con R1C_BROWSER_URL apuntando al dev server. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const url = process.env.R1C_BROWSER_URL;
const chromePath = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const enabled = Boolean(url && existsSync(chromePath));
let chrome: ReturnType<typeof Bun.spawn>;
let socket: WebSocket;
let send: (method: string, params?: object) => Promise<any>;
let run: <T = unknown>(expression: string) => Promise<T>;

function mockBridge(): void {
  const w = window as unknown as Record<string, any>;
  let id = 0;
  w.__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener() {} };
  w.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: 'main' }, currentWebview: { label: 'main' } },
    transformCallback(cb: unknown) { w['_' + (++id)] = cb; return id; },
    unregisterCallback() {}, convertFileSrc: (value: string) => value,
    invoke(command: string, args: any) {
      if (command.startsWith('plugin:')) return Promise.resolve(null);
      if (command === 'get_presentation_mode') return Promise.resolve(false);
      if (command === 'set_presentation_mode') return Promise.resolve(Boolean(args.active));
      if (command === 'lock_status') return Promise.resolve({ enabled: false, locked: false, timeoutMinutes: 5, retryAfterSeconds: 0 });
      if (command === 'wa_status') return Promise.resolve({ state: 'connected', history: 'complete' });
      if (command === 'wa_chats_list') return Promise.resolve({ chats: [], next_cursor: null });
      if (command === 'wa_chat_avatar') { w.__avatars = (w.__avatars ?? 0) + 1; return Promise.resolve({ png: null }); }
      if (command === 'wa_new_chat') {
        if (args.params.action === 'contacts') return Promise.resolve({ status: 'contacts', contacts: [{
          jid: '51999000111@s.whatsapp.net', name: 'Tú', phone: '+51 999 000 111', saved: true, own: true,
        }, ...Array.from({ length: 4999 }, (_, i) => ({
          jid: `${51900000000 + i}@s.whatsapp.net`, name: `Persona ${String(i).padStart(4, '0')}`,
          phone: `+51 900 ${String(i).padStart(4, '0')}`, saved: true, own: false,
        }))] });
        if (args.params.action === 'lookup') {
          w.__lookups = (w.__lookups ?? 0) + 1;
          return Promise.resolve(w.__lookups === 1 ? { status: 'unavailable' }
            : { status: 'found', jid: '51999111222@s.whatsapp.net', phone: '+51 999 111 222' });
        }
        return Promise.resolve({ status: 'ready', phone: '+51 999 111 222' });
      }
      return Promise.resolve({});
    },
  };
}

async function start(): Promise<void> {
  const profile = `/private/tmp/kiubapp-new-chat-browser-${process.pid}-${Date.now()}`;
  chrome = Bun.spawn([chromePath, '--headless=new', '--remote-debugging-port=0', '--use-mock-keychain',
    '--no-first-run', '--disable-gpu', `--user-data-dir=${profile}`, 'about:blank'], { stdout: 'ignore', stderr: 'ignore' });
  for (let i = 0; i < 100 && !existsSync(join(profile, 'DevToolsActivePort')); i++) await Bun.sleep(100);
  const port = readFileSync(join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json() as any[];
  socket = new WebSocket(targets.find((target) => target.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve) => { socket.onopen = resolve; });
  let id = 0;
  const pending = new Map<number, (value: any) => void>();
  socket.onmessage = (event) => { const message = JSON.parse(String(event.data)); pending.get(message.id)?.(message); };
  send = (method, params = {}) => new Promise((resolve) => { pending.set(++id, resolve); socket.send(JSON.stringify({ id, method, params })); });
  run = async (expression) => {
    const response = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (response.result.exceptionDetails) throw new Error(response.result.exceptionDetails.text);
    return response.result.result.value;
  };
  await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${mockBridge})()` });
  await send('Page.navigate', { url });
  await Bun.sleep(1800);
}

describe.skipIf(!enabled)('Nuevo chat con 5000 contactos simulados', () => {
  beforeAll(start, 30_000);
  afterAll(async () => { socket?.close(); chrome?.kill(); if (chrome) await chrome.exited; });

  test('monta una ventana pequeña y navega más allá de ella con flechas', async () => {
    const metrics = await run<{ rows: number; avatars: number; elapsed: number; first: string }>(`(async()=>{
      const start=performance.now(); document.querySelector('[aria-label="Nuevo chat"]').click();
      for(let i=0;i<180;i++){await new Promise(requestAnimationFrame);if(document.querySelector('[data-contact-index]'))break}
      await new Promise(r=>setTimeout(r,150));return {rows:document.querySelectorAll('[data-contact-index]').length,avatars:window.__avatars||0,elapsed:performance.now()-start,first:document.querySelector('[data-contact-index="0"]').innerText};
    })()`);
    expect(metrics.rows).toBeLessThan(40);
    expect(metrics.avatars).toBeLessThan(40);
    expect(metrics.first).toContain('Tú');
    const keyboard = await run<{ focused: string; rows: number; scroll: number }>(`(async()=>{
      const input=document.querySelector('[aria-label="Buscar por nombre o número"]'); input.focus();
      for(let i=0;i<80;i++){document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));await new Promise(r=>setTimeout(r,0));}
      return {focused:document.activeElement.dataset.contactIndex,rows:document.querySelectorAll('[data-contact-index]').length,scroll:document.querySelector('[data-new-chat-scroll]').scrollTop};
    })()`);
    expect(keyboard.focused).toBe('79'); expect(keyboard.scroll).toBeGreaterThan(0); expect(keyboard.rows).toBeLessThan(40);
    await run(`(()=>{const e=document.querySelector('[data-new-chat-scroll]');e.scrollTop=0;e.dispatchEvent(new Event('scroll'));})()`);
    await Bun.sleep(200);
    const image = await send('Page.captureScreenshot', { format: 'png' });
    mkdirSync('.pipeline/logs/r1c', { recursive: true });
    writeFileSync('.pipeline/logs/r1c/nuevo-chat-5000.png', Buffer.from(image.result.data, 'base64'));
  }, 30_000);

  test('reintenta con Intro sin editar el texto', async () => {
    const outcome = await run<{ retry: boolean; calls: number; found: boolean }>(`(async()=>{
      const input=document.querySelector('[aria-label="Buscar por nombre o número"]');input.value='999111222';input.dispatchEvent(new Event('input',{bubbles:true}));
      await new Promise(r=>setTimeout(r,100));input.focus();input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await new Promise(r=>setTimeout(r,100));
      const retry=document.body.innerText.includes('Reintentar');input.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await new Promise(r=>setTimeout(r,100));
      return {retry,calls:window.__lookups,found:document.body.innerText.includes('+51 999 111 222')};
    })()`);
    expect(outcome).toEqual({ retry: true, calls: 2, found: true });
  });

  test('Escape respeta diálogos y cierra desde fuera; un aviso y Archivados también cierran', async () => {
    const protectedDialog = await run<boolean>(`(()=>{const d=document.createElement('div');d.setAttribute('role','dialog');d.style.cssText='position:fixed;width:20px;height:20px';document.body.append(d);document.activeElement.blur();document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));const kept=!!document.querySelector('[aria-label="Buscar por nombre o número"]');d.remove();return kept})()`);
    expect(protectedDialog).toBe(true);
    const closed = await run<boolean>(`(async()=>{document.activeElement.blur();document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));await new Promise(r=>setTimeout(r,50));return !document.querySelector('[aria-label="Buscar por nombre o número"]')})()`);
    expect(closed).toBe(true);
    await run(`document.querySelector('[aria-label="Nuevo chat"]').click()`); await Bun.sleep(100);
    const external = await run<boolean>(`(async()=>{window.dispatchEvent(new CustomEvent('shell-open-chat',{detail:{chatJid:'51999111222@s.whatsapp.net',name:'Prueba'}}));await new Promise(r=>setTimeout(r,50));return !document.querySelector('[aria-label="Buscar por nombre o número"]')})()`);
    expect(external).toBe(true);
    await run(`document.querySelector('[aria-label="Nuevo chat"]').click()`); await Bun.sleep(100);
    const archived = await run<boolean>(`(async()=>{const bus=await import('/src/scripts/conversation-bus.ts');bus.setChatPanelView('archived');await new Promise(r=>setTimeout(r,100));return !document.querySelector('[aria-label="Buscar por nombre o número"]')&&document.body.innerText.includes('Archivados')})()`);
    expect(archived).toBe(true);
  }, 30_000);
});
