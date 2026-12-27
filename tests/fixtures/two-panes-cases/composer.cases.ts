import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test';
import { cleanup, log, lastArgs, resetLog, wait } from '../two-panes-harness';
import { selectConversation } from '../../../src/scripts/conversation-bus';

// Doble propio del pegado: se añade sobre el de wa.ts sin quitar lo demás.
const wa = await import('../../../src/lib/tauri/wa');
const original = { ...wa };
mock.module(import.meta.resolve('../../../src/lib/tauri/wa.ts'), () => ({
  ...original,
  waPasteAttachment: async (...args: unknown[]) => {
    log('wa:paste', ...args);
    return { files: [], rejected: [], selected: 0 };
  },
}));
const { handleComposerPaste } = await import('../../../src/scripts/composer-paste-runtime');

beforeEach(cleanup);
afterAll(cleanup);

const imagePaste = () => Object.assign(new Event('paste', { cancelable: true }), {
  clipboardData: { types: ['Files'], items: [{ kind: 'file', type: 'image/png' }], files: [{ type: 'image/png' }] },
}) as unknown as ClipboardEvent;

describe('3e · pegar va al chat del cuadro (L2)', () => {
  test('pegar una imagen en un cuadro usa su chat, no el último seleccionado', async () => {
    selectConversation({ jid: 'b', name: 'b', kind: 'direct' });
    resetLog();
    const options = { chatJid: 'a', editing: false, voiceActive: false, setError: () => {} };
    handleComposerPaste(imagePaste(), options);
    await wait(5);
    expect(lastArgs('wa:paste')?.[0]).toBe('a');
  });
});
