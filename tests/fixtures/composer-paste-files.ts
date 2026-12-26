/** Portapapeles con archivos y rescate de texto; IPC sintético. Se ejecuta aparte. */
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
type Response = AttachmentPickResult & { text?: string };
const calls: { cmd: string; args: Args }[] = [];
let reply: (args: Args) => Promise<Response> | Response = () => ({ files: [], rejected: [], selected: 0 });
async function invoke(cmd: string, args: Args = {}): Promise<unknown> {
  calls.push({ cmd, args });
  if (cmd === 'wa_paste_attachment') return reply(args);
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
const photo = (name = 'foto.png', batchId = 'b1', index = 0): Attachment => ({
  batchId, index, name, kind: 'image', size: 94,
  preview: { url: 'asset://x', mime: 'image/png' },
});
function pasteEvent(values: Record<string, string>, types: string[]) {
  let prevented = false;
  const event = {
    clipboardData: { getData: (type: string) => values[type] ?? '', types },
    preventDefault() { prevented = true; },
  } as unknown as ClipboardEvent;
  return { event, prevented: () => prevented };
}
function reset(): void {
  calls.length = 0;
  mediaUi.dropped = [];
  reply = () => ({ files: [], rejected: [], selected: 0 });
  selectConversation(direct);
}

// Finder: types Files aunque haya el nombre como texto → se pide a Rust y se añade.
reset();
reply = () => ({ files: [photo('foto con espacios ñ.png')], rejected: [], selected: 1 });
{
  const { event, prevented } = pasteEvent({ 'text/plain': 'foto con espacios ñ.png' }, ['Files', 'text/plain']);
  const errors: string[] = [];
  handleComposerPaste(event, { editing: false, voiceActive: false, setError: (m) => errors.push(m) });
  assert.equal(prevented(), true);
  await wait();
  assert.equal(calls.filter((c) => c.cmd === 'wa_paste_attachment').length, 1);
  assert.equal(mediaUi.dropped[0]?.name, 'foto con espacios ñ.png');
  assert.equal(calls.some((c) => c.cmd === 'wa_send_dropped'), false);
  assert.deepEqual(errors, ['']);
}

// Texto de verdad (sin Files) sigue su camino nativo.
reset();
{
  const { event, prevented } = pasteEvent({ 'text/plain': 'hola' }, ['text/plain']);
  handleComposerPaste(event, { editing: false, voiceActive: false, setError: () => {} });
  await wait();
  assert.equal(prevented(), false);
  assert.equal(calls.length, 0);
}

// Si Rust no encuentra imagen pero devuelve texto, se rescata en el cuadro.
reset();
reply = () => ({ files: [], rejected: [], selected: 0, text: 'texto que WebKit ocultó' });
{
  const { event, prevented } = pasteEvent({}, ['Files']);
  const inserted: string[] = [];
  handleComposerPaste(event, {
    editing: false, voiceActive: false, setError: () => {},
    insertText: (text) => inserted.push(text),
  });
  assert.equal(prevented(), true);
  await wait();
  assert.deepEqual(inserted, ['texto que WebKit ocultó']);
  assert.equal(mediaUi.dropped.length, 0);
}

// Archivo no imagen: rechazo con el texto existente.
reset();
reply = () => ({ files: [], rejected: [{ code: 'media_unsupported_format' }], selected: 1 });
{
  const { event, prevented } = pasteEvent({ 'text/plain': 'informe.pdf' }, ['Files', 'text/plain']);
  const errors: string[] = [];
  handleComposerPaste(event, { editing: false, voiceActive: false, setError: (m) => errors.push(m) });
  assert.equal(prevented(), true);
  await wait();
  assert.equal(errors.at(-1), 'No se pudo añadir el archivo: formato no admitido.');
  assert.equal(mediaUi.dropped.length, 0);
}

// Cambio de lote durante la lectura con rechazo y files vacío: no se vacía la bandeja actual.
reset();
mediaUi.dropped = [photo('actual-1.png', 'b2', 0), photo('actual-2.png', 'b2', 1)];
reply = () => ({ files: [], rejected: [{ code: 'media_unsupported_format' }], selected: 1 });
{
  const { event } = pasteEvent({ 'text/plain': 'x.png' }, ['Files', 'text/plain']);
  handleComposerPaste(event, { editing: false, voiceActive: false, setError: () => {} });
  await wait();
  assert.equal(mediaUi.dropped.length, 2);
  assert.equal(mediaUi.dropped[0]?.name, 'actual-1.png');
}

console.log('composer paste files flow passed');
process.exit(0);
