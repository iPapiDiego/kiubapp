/** Escenarios de C3: enlace enviado con su vista previa aún en vuelo. */
import { strict as assert } from 'node:assert';
import {
  A, B, accountReset, clock, loadUndo, lock, mediaUi, mount, out, reply, sent, settle, storage,
} from './undo-send-harness';

const LINK = 'https://example.com/a';
const OTHER = 'https://other.example/b';
const preview = (token = 'tok', url = LINK) => ({
  token, url, domain: 'example.com', title: 'Título', description: '', thumb: null, width: 0, height: 0,
});
const texts = (): string[] => sent().map((params) => params.text);

async function setup(undo = '5') {
  storage.set('undo-send', undo);
  const undoApi = await loadUndo();
  const session = await import('../../src/scripts/link-preview-session.ts');
  const app = await mount(A);
  return { undo: undoApi, session, app };
}

function pending(session: typeof import('../../src/scripts/link-preview-session.ts'), jid = A, url = LINK, id = 'req-1') {
  const cancelled: string[] = [];
  const handle = session.beginPendingLinkPreview(jid, url, id, () => { cancelled.push(id); });
  return { handle, cancelled };
}

export const scenarios: Record<string, () => Promise<void>> = {
  async 'llega-a-tiempo'() {
    const { session, app } = await setup('off');
    const { handle, cancelled } = pending(session);
    await app.press(LINK);
    assert.deepEqual(app.controller.messages.map((m) => [m.text, m.status]), [[LINK, 'pending']]);
    assert.deepEqual(sent(), []);
    await clock.advance(1500);
    assert.deepEqual(sent(), []);
    handle.resolve(preview());
    await settle();
    assert.equal(sent().length, 1);
    assert.equal(sent()[0]?.text, LINK);
    assert.equal(sent()[0]?.link_preview_token, 'tok');
    assert.deepEqual(cancelled, []);
    await clock.advance(5000);
    assert.equal(sent().length, 1);
  },

  async 'no-llega'() {
    const { session, app } = await setup('off');
    const { handle, cancelled } = pending(session);
    await app.press(LINK);
    await clock.advance(1999);
    assert.deepEqual(sent(), []);
    await clock.advance(1);
    assert.equal(sent().length, 1);
    assert.equal(sent()[0]?.link_preview_token, undefined);
    assert.deepEqual(cancelled, ['req-1']);
    handle.resolve(preview('tarde'));
    await settle();
    await clock.advance(5000);
    assert.equal(sent().length, 1);
    assert.equal(sent()[0]?.link_preview_token, undefined);
  },

  async 'falla'() {
    const { session, app } = await setup('off');
    const { handle } = pending(session);
    await app.press(LINK);
    handle.resolve(null);
    await settle();
    assert.equal(sent().length, 1);
    assert.equal(sent()[0]?.link_preview_token, undefined);
  },

  async 'vista-durante-deshacer'() {
    const { session, app } = await setup();
    const { handle } = pending(session);
    await app.press(LINK);
    assert.deepEqual(app.controller.messages.map((m) => [m.text, m.status]), [[LINK, 'pending']]);
    await clock.advance(4000);
    handle.resolve(preview('tok-2'));
    await settle();
    assert.deepEqual(sent(), []);
    await clock.advance(1000);
    assert.equal(sent().length, 1);
    assert.equal(sent()[0]?.link_preview_token, 'tok-2');
  },

  async 'deshacer'() {
    const { undo, session, app } = await setup();
    const { handle, cancelled } = pending(session);
    await app.press(LINK);
    await clock.advance(1000);
    assert.equal(undo.undoSend(A), true);
    await settle();
    assert.equal(app.controller.getDraft(A), LINK);
    assert.deepEqual(app.controller.messages, []);
    assert.deepEqual(cancelled, ['req-1']);
    handle.resolve(preview());
    await settle();
    await clock.advance(60_000);
    assert.deepEqual(sent(), []);
    assert.equal(undo.pendingUndo(A), null);
  },

  async 'segundo-mensaje'() {
    const { session, app } = await setup('off');
    const { handle } = pending(session);
    await app.press(LINK);
    await app.press('segundo');
    await clock.advance(1000);
    assert.deepEqual(sent(), []);
    handle.resolve(preview('tok-3'));
    await settle();
    assert.deepEqual(texts(), [LINK, 'segundo']);
    assert.equal(sent()[0]?.link_preview_token, 'tok-3');
    assert.equal(sent()[1]?.link_preview_token, undefined);
  },

  async 'segundo-archivo'() {
    const { app } = await setup('off');
    await app.press(LINK);
    mediaUi.dropped = [{ batchId: 'b1', index: 0, name: 'x.pdf', kind: 'document', size: 1, preview: null }];
    void app.controller.sendDropped('document');
    await clock.advance(2000);
    await settle();
    assert.deepEqual(out.map((call) => call.name), ['sendText', 'sendDropped']);
    assert.equal(sent()[0]?.link_preview_token, undefined);
  },

  async 'doble-intro'() {
    const { session, app } = await setup('off');
    const { handle } = pending(session);
    const { createComposerInput } = await import('../../src/scripts/composer-input.ts');
    const { createComposerSend } = await import('../../src/scripts/composer-send.ts');
    let text = LINK;
    let submits = 0;
    const send = createComposerSend({
      editing: () => false, hasAttachments: () => false, getText: () => text,
      setText: (value) => { text = value; }, getArea: () => null, getDraft: () => '',
      outgoing: () => ({ text }), saveEdit: async () => {}, stopTyping: () => {}, autosize: () => {},
      closeEmoji: () => {}, closeMedia: () => {}, markSent: () => {},
      onchange: () => {}, onsend: (value) => { submits += 1; void app.controller.send(value); },
      onsenddropped: async () => false,
    });
    const input = createComposerInput({
      getText: () => text, setText: (value) => { text = value; }, getArea: () => null,
      editing: () => false, onchange: () => {},
      mention: { input() {}, handleKey: () => false, close() {}, open: false },
      quick: { input() {}, handleKey: () => false, close() {}, open: false },
      typing: { update() {} }, closeEmoji() {}, autosize: () => {},
      submit: () => send.submit(), undo: () => false,
    });
    const enter = {
      key: 'Enter', shiftKey: false, isComposing: false, keyCode: 13, preventDefault() {},
    } as unknown as KeyboardEvent;
    input.handleKey(enter);
    input.handleKey(enter);
    await settle();
    assert.equal(submits, 1);
    assert.equal(text, '');
    assert.deepEqual(app.controller.messages.map((m) => [m.text, m.status]), [[LINK, 'pending']]);
    assert.deepEqual(sent(), []);
    await clock.advance(1000);
    handle.resolve(preview('tok-doble'));
    await settle();
    assert.equal(sent().length, 1);
    assert.equal(sent()[0]?.text, LINK);
    assert.equal(sent()[0]?.link_preview_token, 'tok-doble');
  },

  async 'cambio-de-chat'() {
    const { session, app } = await setup('off');
    const { handle } = pending(session);
    await app.press(LINK);
    await app.open(B);
    handle.cancel();
    await settle();
    assert.equal(sent().length, 1);
    assert.equal(sent()[0]?.chat_jid, A);
    assert.equal(sent()[0]?.link_preview_token, undefined);
  },

  async 'bloqueo'() {
    const { session, app } = await setup('off');
    const { handle, cancelled } = pending(session);
    await app.press(LINK);
    assert.deepEqual(sent(), []);
    await lock();
    await settle();
    assert.deepEqual(cancelled, ['req-1']);
    handle.resolve(preview());
    await settle();
    await clock.advance(60_000);
    assert.deepEqual(sent(), []);
  },

  async 'otro-enlace'() {
    const { session, app } = await setup('off');
    const { handle } = pending(session);
    await app.press(OTHER);
    await settle();
    assert.equal(sent().length, 1);
    assert.equal(sent()[0]?.text, OTHER);
    assert.equal(sent()[0]?.link_preview_token, undefined);
    handle.resolve(preview());
    await settle();
    assert.equal(sent().length, 1);
    assert.equal(sent()[0]?.link_preview_token, undefined);
  },

  async 'respuesta-privada'() {
    const { session, app } = await setup('off');
    const { handle } = pending(session);
    const quoted = reply('cita-1', B, { from_me: false, text: 'pregunta' });
    app.controller.setReply(quoted);
    await app.press(LINK);
    handle.resolve(preview('tok-resp'));
    await settle();
    assert.equal(sent().length, 1);
    assert.equal(sent()[0]?.link_preview_token, 'tok-resp');
    assert.equal(sent()[0]?.reply_to, quoted.id);
    assert.equal(sent()[0]?.reply_chat_jid, B);
  },

  async 'otra-cuenta'() {
    const { session, app } = await setup('off');
    const { handle } = pending(session);
    await accountReset();
    await app.open(A);
    await app.press(LINK);
    await settle();
    assert.equal(sent().length, 1);
    assert.equal(sent()[0]?.link_preview_token, undefined);
    handle.resolve(preview());
    await settle();
    assert.equal(sent().length, 1);
    assert.equal(sent()[0]?.link_preview_token, undefined);
  },
};

const name = process.argv[2] ?? '';
const run = scenarios[name];
if (!run) throw new Error(`escenario desconocido: ${name}`);
try {
  await run();
  console.log(`ok ${name}`);
  process.exit(0);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
