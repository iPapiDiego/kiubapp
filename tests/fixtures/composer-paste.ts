/** Compositor real de pegado con IPC sintético. Se ejecuta aparte: mock.module es global. */
import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import type { Attachment, AttachmentPickResult } from '../../src/types/wa';

Bun.plugin({ name: 'svelte-runes', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });
const windowTarget = Object.assign(new EventTarget(), { __TAURI_INTERNALS__: {} });
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { waState: 'connected', locked: 'false' } },
  visibilityState: 'visible', hasFocus: () => true, querySelector: () => null,
});
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });

type Args = Record<string, any>;
const calls: { cmd: string; args: Args }[] = [];
let pasteReply: (args: Args) => Promise<AttachmentPickResult> | AttachmentPickResult = () => ({ files: [], rejected: [], selected: 0 });
async function invoke(cmd: string, args: Args = {}): Promise<unknown> {
  calls.push({ cmd, args });
  if (cmd === 'wa_paste_attachment') return pasteReply(args);
  return {};
}
const real = await import('@tauri-apps/api/core');
mock.module('@tauri-apps/api/core', () => ({ ...real, invoke, convertFileSrc: (path: string) => path }));
mock.module('@tauri-apps/api/event', () => ({ listen: async () => () => {}, emit: async () => {} }));

const { selectConversation } = await import('../../src/scripts/conversation-bus.ts');
const { mediaUi } = await import('../../src/scripts/conversation-media-state.svelte.ts');
const { handleComposerPaste } = await import('../../src/scripts/composer-paste-runtime.ts');

const wait = () => new Promise((resolve) => setTimeout(resolve, 5));
const direct = { jid: 'demo-a@s.whatsapp.net', name: 'Demo', kind: 'direct' as const };
const other = { jid: 'demo-b@s.whatsapp.net', name: 'Otro', kind: 'direct' as const };
const channel = { jid: '123@newsletter', name: 'Canal', kind: 'channel' as const };
const photo = (name = 'imagen-pegada.png', batchId = 'b1', index = 0): Attachment => ({
  batchId, index, name, kind: 'image', size: 94,
  preview: { url: 'asset://x', mime: 'image/png' },
});
function pasteEvent(values: Record<string, string> = {}) {
  let prevented = false;
  const event = {
    clipboardData: { getData: (type: string) => values[type] ?? '' },
    preventDefault() { prevented = true; },
  } as unknown as ClipboardEvent;
  return { event, prevented: () => prevented };
}
function reset(): void {
  calls.length = 0;
  mediaUi.dropped = [];
  pasteReply = () => ({ files: [], rejected: [], selected: 0 });
  selectConversation(direct);
}
const paste = (event: ClipboardEvent, options = {}) => {
  const errors: string[] = [];
  handleComposerPaste(event, {
    editing: false, voiceActive: false, setError: (message) => errors.push(message), ...options,
  });
  return errors;
};

// P1: imagen pegada → bandeja con vista previa, sin enviar.
reset();
pasteReply = () => ({ files: [photo()], rejected: [], selected: 1 });
{
  const { event, prevented } = pasteEvent();
  const errors = paste(event);
  assert.equal(prevented(), true);
  await wait();
  const pastes = calls.filter((call) => call.cmd === 'wa_paste_attachment');
  assert.equal(pastes.length, 1);
  assert.deepEqual(pastes[0]!.args, { chatJid: direct.jid, batchId: null });
  assert.equal(mediaUi.dropped.length, 1);
  assert.equal(mediaUi.dropped[0]!.preview?.mime, 'image/png');
  assert.equal(calls.some((call) => call.cmd === 'wa_send_dropped' || call.cmd === 'wa_send_text'), false);
  assert.deepEqual(errors, ['']);
}

// P2: si hay texto, el pegado normal sigue intacto.
reset();
{
  const { event, prevented } = pasteEvent({ 'text/plain': 'hola', 'image/png': 'x' });
  paste(event);
  await wait();
  assert.equal(prevented(), false);
  assert.equal(calls.length, 0);
  assert.equal(mediaUi.dropped.length, 0);
}

// P5: no se pega al editar, grabar voz, en canal ni con 20 adjuntos.
reset();
mediaUi.dropped = [photo('a.png', 'b1', 0)];
for (const options of [{ editing: true }, { voiceActive: true }]) {
  const { event, prevented } = pasteEvent();
  paste(event, options);
  await wait();
  assert.equal(prevented(), false);
  assert.equal(calls.length, 0);
  assert.equal(mediaUi.dropped.length, 1);
}
selectConversation(channel);
{
  const { event, prevented } = pasteEvent();
  paste(event);
  await wait();
  assert.equal(prevented(), false);
  assert.equal(calls.length, 0);
}
reset();
mediaUi.dropped = Array.from({ length: 20 }, (_, index) => photo(`f${index}.png`, 'b1', index));
{
  const { event, prevented } = pasteEvent();
  paste(event);
  await wait();
  assert.equal(prevented(), false);
  assert.equal(calls.length, 0);
  assert.equal(mediaUi.dropped.length, 20);
}

// P5: usa el lote del chat actual y suma al existente.
reset();
mediaUi.dropped = [photo('a.png', 'lote-7', 0)];
pasteReply = () => ({
  files: [photo('a.png', 'lote-7', 0), photo('imagen-pegada.png', 'lote-7', 1)],
  rejected: [], selected: 1,
});
{
  const { event } = pasteEvent();
  paste(event);
  await wait();
  assert.equal(calls.find((call) => call.cmd === 'wa_paste_attachment')?.args.batchId, 'lote-7');
  assert.equal(mediaUi.dropped.length, 2);
}

// P4/P5: rechazo por tamaño con el texto de attachment-errors y bandeja intacta.
reset();
mediaUi.dropped = [photo('a.png', 'b1', 0)];
pasteReply = () => ({
  files: mediaUi.dropped,
  rejected: [{ code: 'media_too_large', limitMb: 64 }], selected: 1,
});
{
  const { event } = pasteEvent();
  const errors = paste(event);
  await wait();
  assert.equal(errors.at(-1), 'No se pudo añadir el archivo: demasiado grande (máximo 64 MB).');
  assert.equal(mediaUi.dropped.length, 1);
}

// P4: si cambia el chat mientras se lee, se limpia el lote nuevo.
reset();
pasteReply = async () => {
  selectConversation(other);
  return { files: [photo('x.png', 'lote-viejo', 0)], rejected: [], selected: 1 };
};
{
  const { event } = pasteEvent();
  paste(event);
  await wait();
  const cleared = calls.find((call) => call.cmd === 'wa_clear_dropped');
  assert.equal(cleared?.args.batchId, 'lote-viejo');
  assert.equal(mediaUi.dropped.length, 0);
}

// Errores del comando con código estable.
reset();
pasteReply = async () => { throw 'media_unsupported_format'; };
{
  const { event } = pasteEvent();
  const errors = paste(event);
  await wait();
  assert.equal(errors.at(-1), 'No se pudo añadir el archivo: formato no admitido.');
  assert.equal(mediaUi.dropped.length, 0);
}

console.log('composer paste flow passed');
process.exit(0);
