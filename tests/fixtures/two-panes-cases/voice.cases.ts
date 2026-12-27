import { afterEach, describe, expect, test } from 'bun:test';
import '../two-panes-harness';
import { loadHarnessRuntime } from '../composer-harness';
import type { VoiceRecorderController } from '../../../src/scripts/voice-recorder.svelte';
import type { Message } from '../../../src/types/wa';

/** Módulo nuevo de 3e: la misma grabadora vista desde el panel de un chat. */
type ForPanel = (voice: VoiceRecorderController, jid: () => string) => {
  readonly active: boolean;
  start(): Promise<void>;
  cancel(): void;
  onChatChange(jid: string | null): void;
};

const runtime = await loadHarnessRuntime();
// Importación dinámica: el compilador de runas se registra al cargar el arnés.
const { createVoiceRecorder } = await import('../../../src/scripts/voice-recorder.svelte');
const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));

async function setup() {
  const path = '../../../src/scripts/conversation-panel-voice';
  const { voiceForPanel } = await import(path) as { voiceForPanel: ForPanel };
  let voice!: VoiceRecorderController;
  const messages: Message[] = [];
  stops.push(runtime.effectRoot(() => {
    voice = createVoiceRecorder({
      native: false, platform: 'macos', getMessages: () => messages, setMessages: () => {},
      getReply: () => null, clearReply: () => {}, scheduleDemo: () => {},
    });
  }));
  stops.push(() => voice.cancel());
  return { voice, a: voiceForPanel(voice, () => 'a'), b: voiceForPanel(voice, () => 'b') };
}

describe('3e · grabar es de un solo panel (L2)', () => {
  test('la nota empezada en un panel no aparece ni se cancela desde el otro', async () => {
    const { voice, a, b } = await setup();
    a.onChatChange('a');
    await a.start();
    expect(a.active).toBe(true);
    expect(b.active).toBe(false);
    b.onChatChange('c');
    b.cancel();
    expect(voice.active).toBe(true);
    expect(a.active).toBe(true);
    await b.start();
    expect(b.active).toBe(false);
  });
});
