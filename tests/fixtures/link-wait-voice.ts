/** La voz no espera al enlace: sale en el acto aunque haya una vista previa en curso. */
import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

Bun.plugin({ name: 'svelte-runes-link-voice', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const CLIENT = pathToFileURL(resolve(ROOT, 'node_modules/svelte/src/internal/client/index.js')).href;
const runtimeJs = compileModule(
  "export { flush as flushSync, effect_root as effectRoot } from 'svelte/internal/client';",
  { filename: 'link-voice.svelte.js', generate: 'client' },
).js.code.replaceAll("'svelte/internal/client'", JSON.stringify(CLIENT))
  .replaceAll('"svelte/internal/client"', JSON.stringify(CLIENT));
const runtime = await import(`data:text/javascript;base64,${Buffer.from(runtimeJs).toString('base64')}`) as {
  flushSync(): void; effectRoot(fn: () => void): () => void;
};

const calls: string[] = [];
let status = { state: 'recording', elapsed_ms: 1200, level: 20 };
mock.module('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string, args: any = {}) => {
    calls.push(cmd);
    if (cmd === 'wa_voice_start') return { state: 'recording', elapsed_ms: 0, level: 0 };
    if (cmd === 'wa_voice_status') return status;
    if (cmd === 'wa_voice_cancel') { status = { state: 'idle', elapsed_ms: 0, level: 0 }; return status; }
    if (cmd === 'wa_voice_send') {
      const id = String(args.clientId ?? '').replaceAll('-', '').toUpperCase();
      return { message: {
        id, chat_jid: 'a', sender_jid: '', sender_name: 'Tú', from_me: true, timestamp: 1,
        kind: 'voice', text: null, caption: null, media: null, quoted: null, reactions: [],
        status: 'sent', edited: false, starred: false,
      } };
    }
    return null;
  },
  convertFileSrc: (p: string) => p, isTauri: () => true, Channel: class {}, Resource: class {}, transformCallback: () => 0,
}));
mock.module('@tauri-apps/api/event', () => ({
  listen: async () => () => {}, emit: async () => {}, once: async () => () => {},
}));

const windowTarget = new EventTarget();
const documentTarget = Object.assign(new EventTarget(), {
  documentElement: { dataset: { locked: 'false' } }, visibilityState: 'visible', hasFocus: () => true, querySelector: () => null,
});
Object.assign(globalThis, { window: windowTarget, document: documentTarget, HTMLElement: class {} });

const { createVoiceRecorder } = await import('../../src/scripts/voice-recorder.svelte.ts');
const { beginLinkSendWait, clearLinkPreviewSession } = await import('../../src/scripts/link-preview-session.ts');

const tick = async (): Promise<void> => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
  runtime.flushSync();
};

let messages: any[] = [];
let recorder: ReturnType<typeof createVoiceRecorder> | null = null;
runtime.effectRoot(() => {
  recorder = createVoiceRecorder({
    native: true, platform: 'macos',
    getMessages: () => messages,
    setMessages: (next) => { messages = next; },
    getReply: () => null,
    clearReply: () => {},
    scheduleDemo: () => {},
  });
});
const voice = recorder!;
voice.onChatChange('a');

await voice.start();
await tick();
assert.equal(voice.active, true);

// Hay un enlace esperando su tarjeta en el mismo chat.
const finish = beginLinkSendWait('a', Date.now());
const sending = voice.send();
assert.equal(calls.filter((cmd) => cmd === 'wa_voice_send').length, 1, 'la voz debe salir sin esperar al enlace');
assert.equal(messages.find((message) => message.kind === 'voice')?.status, 'pending');
await tick();
finish();
await sending;
await tick();
assert.equal(calls.filter((cmd) => cmd === 'wa_voice_send').length, 1);
assert.equal(messages.filter((message) => message.kind === 'voice').length, 1);
clearLinkPreviewSession();
status = { state: 'idle', elapsed_ms: 0, level: 0 };
console.log('ok voz-no-espera');
process.exit(0);
