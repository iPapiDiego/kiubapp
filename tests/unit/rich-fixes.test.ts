import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compileComponent, settle } from '../fixtures/svelte-script-harness';
import { createRetryClientIds } from '../../src/scripts/rich-window';
import { photoErrorMessage } from '../../src/scripts/rich-send';
import { clipChars } from '../../src/scripts/rich-message';
import type { Message } from '../../src/types/wa';

const ROOT = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');
const dataUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;

const sentMessage = (): Message => ({
  id: 'm1', chat_jid: 'c1', sender_jid: '', sender_name: 'Tú', from_me: true, timestamp: 1,
  kind: 'poll', text: null, caption: null, media: null, quoted: null, reactions: [],
  status: 'sent', edited: false, starred: false,
});

describe('un clientId por intento lógico (reintento seguro)', () => {
  test('tras fallo se reutiliza id; texto, chat o cita distintos dan otro; tras éxito, otro', () => {
    let n = 0;
    const ids = createRetryClientIds(() => `id-${++n}`);
    const key = (text: string) => `poll\u0000c1\u0000q1\u0000${text}`;
    const first = ids.clientFor(key('¿Qué?'));
    expect(ids.clientFor(key('¿Qué?'))).not.toBe(first);
    ids.markFailed(key('¿Qué?'), first);
    expect(ids.clientFor(key('¿Qué?'))).toBe(first);
    expect(ids.clientFor(key('¿Otra?'))).not.toBe(first);
    expect(ids.clientFor('poll\u0000c2\u0000q1\u0000¿Qué?')).not.toBe(first);
    expect(ids.clientFor('poll\u0000c1\u0000q2\u0000¿Qué?')).not.toBe(first);
    ids.markSent(key('¿Qué?'), first);
    const afterSuccess = ids.clientFor(key('¿Qué?'));
    expect(afterSuccess).not.toBe(first);
    // Un fallo posterior de la misma clave reutiliza el id nuevo.
    ids.markFailed(key('¿Qué?'), afterSuccess);
    expect(ids.clientFor(key('¿Qué?'))).toBe(afterSuccess);
  });

  test('claves fallidas distintas recuerdan su id; éxito solo borra su clave', () => {
    let n = 0;
    const ids = createRetryClientIds(() => `id-${++n}`);
    const a = ids.clientFor('a');
    ids.markFailed('a', a);
    const b = ids.clientFor('b');
    ids.markFailed('b', b);
    expect(a).not.toBe(b);
    ids.markSent('b', b);
    expect(ids.clientFor('a')).toBe(a);
    expect(ids.clientFor('b')).not.toBe(b);
  });
});

describe('photoError distingue sin conexión', () => {
  test('mensajes de estado con foto', () => {
    expect(photoErrorMessage('media_offline')).toBe('Sin conexión. Conéctate a WhatsApp para publicar.');
    expect(photoErrorMessage('media_unsupported_format')).toBe('Usa una foto JPEG o PNG.');
    expect(photoErrorMessage('media_too_large')).toBe('La foto es demasiado grande.');
    expect(photoErrorMessage(new Error('otro'))).toBe('No se pudo completar la acción. Inténtalo de nuevo.');
  });
});

describe('recorte de nombre por caracteres completos', () => {
  test('no parte emojis ni pares sustitutos', () => {
    const emoji = '😀';
    expect(clipChars(emoji.repeat(120), 100)).toBe(emoji.repeat(100));
    expect(Array.from(clipChars(`a${emoji.repeat(120)}`, 100))).toHaveLength(100);
    expect(clipChars('  Casa  ', 100)).toBe('Casa');
    expect(clipChars('x'.repeat(120), 100)).toHaveLength(100);
    expect(clipChars('😀😀', 1)).toBe('😀');
  });
});

describe('ventanas: mismo client_id tras fallo, otro al cambiar o tras éxito', () => {
  const source = (file: string): string => read(file);
  const windows = [
    'src/components/whatsapp/conversation/PollComposer.svelte',
    'src/components/whatsapp/conversation/LocationDialog.svelte',
    'src/components/whatsapp/conversation/ContactPicker.svelte',
    'src/components/whatsapp/conversation/StickerPanel.svelte',
  ];

  test('las cuatro usan el ayudante común y marcan el éxito', () => {
    for (const file of windows) {
      const text = source(file);
      expect(text, file).toContain('retryClientIds');
      expect(text, file).not.toContain('newClientId');
      expect(text, file).toMatch(/\.markSent\(/);
    }
  });

  test('mientras se envía el botón dice Cerrar y avisa de que se puede cerrar', () => {
    for (const file of windows.slice(0, 3).concat('src/components/whatsapp/status/StatusPhotoDialog.svelte')) {
      const text = source(file);
      expect(text, file).toContain('Se está enviando; puedes cerrar esta ventana');
      expect(text, file).toMatch(/sending\s*\?\s*'Cerrar'\s*:\s*'Cancelar'|busy\s*\?\s*'Cerrar'\s*:\s*'Cancelar'/);
    }
  });
});

type PollApi = {
  question: string;
  options: string[];
  multiple: boolean;
  sending: boolean;
  error: string;
  submit(): Promise<void>;
  close(): void;
  abort(): void;
};

describe('PollComposer real: reintento y cierre mientras envía', () => {
  const scope = globalThis as unknown as {
    __pollComposer?: {
      calls: { chatJid: string; clientId: string; input: Record<string, unknown> }[];
      next: () => Promise<Message | null>;
    };
  };
  let mounted: { set(props: Record<string, unknown>): void; read(): PollApi; stop(): void } | null = null;
  let mount: (props: Record<string, unknown>) => typeof mounted;

  test('compila y monta el script real', async () => {
    mount = await compileComponent<Record<string, unknown>>(
      'src/components/whatsapp/conversation/PollComposer.svelte',
      `({
        get question() { return question; }, set question(value) { question = value; },
        get options() { return options; }, set options(value) { options = value; },
        get multiple() { return multiple; }, set multiple(value) { multiple = value; },
        get sending() { return sending; }, get error() { return error; },
        submit, close, abort
      })`,
      {
        '../../../scripts/rich-send': dataUrl(`
          export function sendPoll(chatJid, clientId, input) {
            const h = globalThis.__pollComposer;
            h.calls.push({ chatJid, clientId, input });
            return h.next();
          }
          export function richErrorMessage() { return 'No se pudo enviar. Inténtalo de nuevo.'; }
          export function newClientId() { throw new Error('no debe usarse'); }
        `),
        '../../ui/Icon.svelte': dataUrl('export default function Icon() {}'),
      },
    ) as unknown as typeof mount;
  });

  const scopeAny = globalThis as unknown as Record<string, unknown>;
  let priorDocument: unknown;
  let priorHTMLElement: unknown;

  beforeEach(() => {
    priorDocument = scopeAny.document;
    priorHTMLElement = scopeAny.HTMLElement;
    scopeAny.document = { activeElement: null };
    scopeAny.HTMLElement = class {};
  });

  afterEach(() => {
    mounted?.stop();
    mounted = null;
    delete scope.__pollComposer;
    if (priorDocument === undefined) delete scopeAny.document;
    else scopeAny.document = priorDocument;
    if (priorHTMLElement === undefined) delete scopeAny.HTMLElement;
    else scopeAny.HTMLElement = priorHTMLElement;
  });

  function setup(responses: (() => Promise<Message | null>)[]) {
    const calls: { chatJid: string; clientId: string; input: Record<string, unknown> }[] = [];
    scope.__pollComposer = {
      calls,
      next: () => {
        const response = responses.shift();
        if (!response) return Promise.reject(new Error('sin respuesta'));
        return response();
      },
    };
    const closed = { count: 0 };
    const sent: Message[] = [];
    const errors: string[] = [];
    mounted = mount({
      chatJid: 'c1', replyTo: 'q1', onclose: () => { closed.count += 1; },
      onsent: (message: Message) => sent.push(message), onerror: (message: string) => errors.push(message),
    })!;
    mounted.read().question = '¿Qué?';
    mounted.read().options = ['A', 'B'];
    return { calls, closed, sent, errors };
  }

  test('fallo y segundo clic usan el mismo client_id; texto distinto y tras éxito, otro', async () => {
    const { calls, errors, sent } = setup([
      () => Promise.reject(new Error('timeout')),
      () => Promise.resolve(sentMessage()),
      () => Promise.resolve(sentMessage()),
      () => Promise.resolve(sentMessage()),
    ]);
    await mounted!.read().submit();
    await settle();
    expect(calls).toHaveLength(1);
    expect(errors).toHaveLength(1);
    const first = calls[0]!.clientId;
    await mounted!.read().submit();
    await settle();
    expect(calls).toHaveLength(2);
    expect(calls[1]!.clientId).toBe(first);
    expect(sent).toHaveLength(1);
    // Tras un éxito, el mismo contenido usa un id nuevo.
    await mounted!.read().submit();
    await settle();
    expect(calls).toHaveLength(3);
    expect(calls[2]!.clientId).not.toBe(first);
    const afterSuccess = calls[2]!.clientId;
    // Cambiar el texto usa otro id (y tras fallar, su reintento lo conserva).
    mounted!.read().question = '¿Otra?';
    await mounted!.read().submit();
    await settle();
    expect(calls).toHaveLength(4);
    expect(calls[3]!.clientId).not.toBe(afterSuccess);
  });

  test('cerrar mientras envía no cancela el envío: onsent llega igual y no se llama dos veces a cerrar', async () => {
    let resolveSend!: (value: Message | null) => void;
    const { calls, closed, sent } = setup([
      () => new Promise<Message | null>((resolve) => { resolveSend = resolve; }),
    ]);
    const pending = mounted!.read().submit();
    await settle();
    expect(mounted!.read().sending).toBe(true);
    // Cerrar con el envío en marcha: cierra la ventana y el envío sigue.
    mounted!.read().close();
    expect(closed.count).toBe(1);
    expect(calls).toHaveLength(1);
    resolveSend(sentMessage());
    await pending;
    await settle();
    expect(sent).toHaveLength(1);
    expect(closed.count).toBe(1);
  });
});

describe('StatusPhotoDialog real: cerrar mientras publica no cancela ni borra la copia', () => {
  type PhotoApi = {
    preview: { token: string; url: string; mime: 'image/jpeg' | 'image/png' } | null;
    caption: string;
    busy: boolean;
    feedback: string;
    error: string;
    publish(): Promise<void>;
    close(): Promise<void>;
    abort(): void;
  };
  const scopeAny = globalThis as unknown as Record<string, unknown>;
  const hook = {
    post: null as null | ((params: unknown) => Promise<Record<string, never> | null>),
    clearCalls: 0,
    calls: [] as unknown[],
  };
  let mounted: { set(props: Record<string, unknown>): void; read(): PhotoApi; stop(): void } | null = null;
  let mount: (props: Record<string, unknown>) => typeof mounted;

  test('compila y monta el script real', async () => {
    mount = await compileComponent<Record<string, unknown>>(
      'src/components/whatsapp/status/StatusPhotoDialog.svelte',
      `({
        get preview() { return preview; }, set preview(value) { preview = value; },
        get caption() { return caption; }, set caption(value) { caption = value; },
        get busy() { return busy; }, get feedback() { return feedback; }, get error() { return error; },
        publish, close, abort
      })`,
      {
        '../../../lib/tauri/rich': dataUrl(`
          export function waStatusPhotoPick() { return Promise.resolve(null); }
          export function waStatusPhotoClear() { globalThis.__statusPhoto.clearCalls += 1; return Promise.resolve(); }
          export function waStatusPostPhoto(params) {
            globalThis.__statusPhoto.calls.push(params);
            return globalThis.__statusPhoto.post(params);
          }
        `),
        '../../../scripts/rich-send': dataUrl(`
          export function photoErrorMessage(error) {
            const text = String(error?.message ?? error);
            if (text.includes('media_offline')) return 'Sin conexión. Conéctate a WhatsApp para publicar.';
            if (text.includes('media_unsupported_format')) return 'Usa una foto JPEG o PNG.';
            if (text.includes('media_too_large')) return 'La foto es demasiado grande.';
            return 'No se pudo completar la acción. Inténtalo de nuevo.';
          }
        `),
        '../../ui/Icon.svelte': dataUrl('export default function Icon() {}'),
      },
    ) as unknown as typeof mount;
  });

  beforeEach(() => {
    scopeAny.document = { activeElement: null };
    scopeAny.HTMLElement = class {};
    (scopeAny as { __statusPhoto?: unknown }).__statusPhoto = hook;
    hook.post = null;
    hook.clearCalls = 0;
    hook.calls = [];
  });

  afterEach(() => {
    mounted?.stop();
    mounted = null;
    delete (scopeAny as { __statusPhoto?: unknown }).__statusPhoto;
    delete scopeAny.document;
    delete scopeAny.HTMLElement;
  });

  function setup() {
    const closed = { count: 0 };
    const published = { count: 0 };
    const failed: string[] = [];
    mounted = mount({
      onclose: () => { closed.count += 1; },
      onpublished: () => { published.count += 1; },
      onfailed: (message: string) => failed.push(message),
    })!;
    mounted.read().preview = { token: 'tok-1', url: 'asset://foto', mime: 'image/jpeg' };
    mounted.read().caption = 'Hola';
    return { closed, published, failed };
  }

  test('si se publica con la ventana cerrada: avisa igual y no toca la copia a mitad', async () => {
    let resolvePost!: (value: Record<string, never> | null) => void;
    hook.post = () => new Promise((resolve) => { resolvePost = resolve; });
    const { closed, published, failed } = setup();
    const running = mounted!.read().publish();
    await settle();
    expect(mounted!.read().busy).toBe(true);
    expect(hook.calls).toHaveLength(1);
    await mounted!.read().close();
    expect(closed.count).toBe(1);
    expect(hook.clearCalls).toBe(0);
    resolvePost({});
    await running;
    await settle();
    expect(published.count).toBe(1);
    expect(failed).toEqual([]);
    expect(closed.count).toBe(1);
    expect(hook.clearCalls).toBe(0);
  });

  test('si falla con la ventana cerrada: la lista lo dice y se limpia la copia', async () => {
    let rejectPost!: (error: unknown) => void;
    hook.post = () => new Promise((_resolve, reject) => { rejectPost = reject; });
    const { closed, published, failed } = setup();
    const running = mounted!.read().publish();
    await settle();
    await mounted!.read().close();
    expect(closed.count).toBe(1);
    rejectPost(new Error('media_offline'));
    await running;
    await settle();
    expect(published.count).toBe(0);
    expect(failed).toEqual(['Sin conexión. Conéctate a WhatsApp para publicar.']);
    expect(hook.clearCalls).toBeGreaterThanOrEqual(1);
  });

  test('cancelar la confirmación nativa no publica y lo dice en la ventana', async () => {
    hook.post = () => Promise.resolve(null);
    const { published, failed } = setup();
    await mounted!.read().publish();
    await settle();
    expect(published.count).toBe(0);
    expect(failed).toEqual([]);
    expect(mounted!.read().feedback).toBe('Publicación cancelada.');
    expect(mounted!.read().preview).toBeNull();
  });

  test('cerrar sin publicar sí descarta la copia privada', async () => {
    const { closed, published } = setup();
    await mounted!.read().close();
    expect(closed.count).toBe(1);
    expect(published.count).toBe(0);
    expect(hook.clearCalls).toBe(1);
  });
});
