import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { compileComponent, settle, type Mounted } from '../fixtures/svelte-script-harness';
import { selectConversation } from '../../src/scripts/conversation-bus';
import { clearLinkPreviewSession, takeOutgoingLinkPreview } from '../../src/scripts/link-preview-session';

interface Props { text: string; editing: boolean }
const JID = '34600000001@s.whatsapp.net';
const LINK = 'https://example.com/a';
const MINUTE = 60_000;

const scope = globalThis as unknown as Record<string, unknown>;
const names = ['window', 'document', 'localStorage', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] as const;
let prior: Record<string, unknown> = {};
let priorNow: () => number;

// Reloj falso: cubre los temporizadores del componente y de sus módulos.
let now = 1_000_000;
let nextTimer = 1;
const timers = new Map<number, { at: number; run: () => void; every?: number }>();
const schedule = (run: () => void, ms = 0, every?: number): number => {
  timers.set(nextTimer, { at: now + ms, run, every });
  return nextTimer++;
};
async function advance(ms: number): Promise<void> {
  const target = now + ms;
  await settle();
  for (let fired = 0; fired < 500; fired++) {
    const next = [...timers].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
    if (!next) break;
    const [id, timer] = next;
    now = Math.max(now, timer.at);
    if (timer.every) timer.at += timer.every;
    else timers.delete(id);
    timer.run();
    await settle();
  }
  now = target;
}

let requests: { url: string; id: string }[] = [];
let cancelled: string[] = [];
let pending = false;
let stored = new Map<string, string>();
const dataset: { locked: string; waState?: string } = { locked: 'false' };
let mounted: Mounted<Props> | null = null;
let mount: (value: Props) => Mounted<Props>;

const preview = (token: string, url: string) => ({
  token, url, domain: 'example.com', title: 'Título', description: '', thumb: null, width: 0, height: 0,
});

beforeAll(async () => {
  mount = await compileComponent<Props>(
    'src/components/whatsapp/conversation/LinkPreviewComposer.svelte', '({ preview, loading })',
  );
});

beforeEach(() => {
  prior = Object.fromEntries(names.map((name) => [name, scope[name]]));
  priorNow = Date.now;
  requests = []; cancelled = []; pending = false; stored = new Map(); timers.clear();
  dataset.locked = 'false';
  const target = new EventTarget() as EventTarget & Record<string, unknown>;
  target.__TAURI_INTERNALS__ = {
    transformCallback: () => 1,
    invoke: (command: string, args: { url: string; requestId: string }) => {
      if (command === 'wa_cancel_link_preview') cancelled.push(args.requestId);
      if (command !== 'wa_link_preview') return Promise.resolve();
      requests.push({ url: args.url, id: args.requestId });
      if (pending) return new Promise(() => {});
      return Promise.resolve({ preview: preview(`token-${requests.length}`, args.url) });
    },
  };
  scope.window = target;
  scope.document = { documentElement: { dataset } };
  scope.localStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => { stored.set(key, value); },
    removeItem: (key: string) => { stored.delete(key); },
  };
  scope.setTimeout = (run: () => void, ms?: number) => schedule(run, ms);
  scope.setInterval = (run: () => void, ms?: number) => schedule(run, ms, Math.max(1, ms ?? 1));
  scope.clearTimeout = scope.clearInterval = (id: number) => { timers.delete(id); };
  Date.now = () => now;
  clearLinkPreviewSession();
  selectConversation({ jid: JID, name: 'Ana', kind: 'direct' });
});

afterEach(() => {
  mounted?.stop();
  mounted = null;
  selectConversation(null);
  clearLinkPreviewSession();
  for (const name of names) scope[name] = prior[name];
  Date.now = priorNow;
});
afterAll(() => timers.clear());

async function write(text: string, editing = false): Promise<Mounted<Props>> {
  mounted = mount({ text, editing });
  await advance(2000);
  return mounted;
}
const token = (text = LINK) => takeOutgoingLinkPreview(JID, text)?.token;

describe('guardas del compositor', () => {
  test('sin impedimentos consulta una vez y deja el token listo', async () => {
    await write(LINK);
    expect(requests.map((r) => r.url)).toEqual([LINK]);
    expect(token()).toBe('token-1');
  });

  test('con el ajuste apagado no consulta', async () => {
    stored.set('link-preview', 'off');
    await write(LINK);
    expect(requests).toHaveLength(0);
  });

  test('bloqueada no consulta', async () => {
    dataset.locked = 'true';
    await write(LINK);
    expect(requests).toHaveLength(0);
  });

  test('en un canal no consulta', async () => {
    selectConversation({ jid: '1@newsletter', name: 'Canal', kind: 'channel' });
    await write(LINK);
    expect(requests).toHaveLength(0);
  });

  test('al editar no consulta', async () => {
    await write(LINK, true);
    expect(requests).toHaveLength(0);
  });
});

describe('cancelación', () => {
  test('al cambiar de chat cancela la consulta en curso', async () => {
    pending = true;
    await write(LINK);
    expect(requests).toHaveLength(1);
    selectConversation({ jid: '2@s.whatsapp.net', name: 'Luis', kind: 'direct' });
    await settle();
    expect(cancelled).toContain(requests[0]!.id);
  });

  test('al desmontar cancela y no vuelve a consultar', async () => {
    pending = true;
    const composer = await write(LINK);
    composer.stop();
    mounted = null;
    expect(cancelled).toContain(requests[0]!.id);
    await advance(20 * MINUTE);
    expect(requests).toHaveLength(1);
  });
});

describe('renovación a los 9 minutos', () => {
  test('pide de nuevo la tarjeta visible y cambia el token', async () => {
    await write(LINK);
    await advance(8 * MINUTE);
    expect(requests).toHaveLength(1);
    await advance(MINUTE + 2000);
    expect(requests.map((r) => r.url)).toEqual([LINK, LINK]);
    expect(token()).toBe('token-2');
  });

  test('es silenciosa: la tarjeta sigue visible mientras se pide', async () => {
    const composer = await write(LINK);
    pending = true;
    await advance(9 * MINUTE + 2000);
    expect(requests).toHaveLength(2);
    expect(composer.read()).toMatchObject({ preview: { title: 'Título' }, loading: false });
  });

  for (const [name, block] of [
    ['el ajuste apagado', () => { stored.set('link-preview', 'off'); }],
    ['la app bloqueada', () => { dataset.locked = 'true'; }],
    ['otro chat abierto', () => { selectConversation({ jid: '2@s.whatsapp.net', name: 'Luis', kind: 'channel' }); }],
  ] as const) {
    test(`con ${name} no renueva`, async () => {
      await write(LINK);
      block();
      await advance(10 * MINUTE);
      expect(requests).toHaveLength(1);
    });
  }
});

describe('punto tras el dominio', () => {
  test('seguido de espacio es fin de frase y sí consulta', async () => {
    await write('mira https://example.com. Ya');
    expect(requests.map((r) => r.url)).toEqual(['https://example.com']);
  });

  test('al final del texto se sigue esperando', async () => {
    await write('mira https://example.com.');
    expect(requests).toHaveLength(0);
  });
});
