/** RichOutbox: espera acotada al enlace en espera, nunca a una subida ni a otra cola. */
import { afterEach, expect, test } from 'bun:test';
import { RichOutbox } from '../../src/scripts/rich-outbox';
import { sendTurn } from '../../src/scripts/conversation-media-actions';
import {
  beginLinkSendWait, clearLinkPreviewSession, waitForPendingLinkSend,
} from '../../src/scripts/link-preview-session';
import { setUndoClock, type UndoClock } from '../../src/scripts/undo-send';

function fakeClock(): UndoClock & { advance(ms: number): void } {
  let time = 1000;
  let next = 0;
  const timers = new Map<number, { due: number; fn: () => void }>();
  const runDue = (target: number): void => {
    for (;;) {
      const due = [...timers].filter(([, timer]) => timer.due <= target).sort((a, b) => a[1].due - b[1].due)[0];
      if (!due) break;
      timers.delete(due[0]);
      time = Math.max(time, due[1].due);
      due[1].fn();
    }
  };
  return {
    now: () => time,
    setTimeout: (fn, ms = 0) => { timers.set(++next, { due: time + ms, fn }); return next; },
    clearTimeout: (handle) => { timers.delete(handle as number); },
    advance(ms) { const end = time + ms; runDue(end); time = end; runDue(end); },
  };
}

const clock = fakeClock();
setUndoClock(clock);
afterEach(() => { clearLinkPreviewSession(); setUndoClock(clock); });

const tick = () => new Promise<void>((resolve) => queueMicrotask(resolve));

test('sticker/rich con una subida larga en curso sale sin esperarla', async () => {
  let releaseUpload!: () => void;
  void sendTurn('chat-upload', () => new Promise<void>((done) => { releaseUpload = done; }));
  const box = new RichOutbox();
  let ran = false;
  const result = await box.run('chat-upload', 'id-1', async () => { ran = true; return 'ok'; });
  expect(result).toBe('ok');
  expect(ran).toBe(true);
  releaseUpload();
});

test('sticker/rich sin enlace en espera no programa espera', () => {
  expect(waitForPendingLinkSend('chat-libre')).toBeNull();
});

test('sticker/rich tras un enlace en espera sale después de entregarse el texto', async () => {
  const finish = beginLinkSendWait('chat-espera', clock.now());
  const box = new RichOutbox();
  let ran = false;
  const pending = box.run('chat-espera', 'id-2', async () => { ran = true; return 'ok'; });
  await tick();
  expect(ran).toBe(false);
  clock.advance(1500);
  await tick();
  expect(ran).toBe(false);
  finish();
  expect(await pending).toBe('ok');
  expect(ran).toBe(true);
});

test('sticker/rich espera como máximo 2 s desde el envío del texto', async () => {
  beginLinkSendWait('chat-tope', clock.now());
  const box = new RichOutbox();
  let ran = false;
  const pending = box.run('chat-tope', 'id-3', async () => { ran = true; return 'ok'; });
  await tick();
  clock.advance(1999);
  await tick();
  expect(ran).toBe(false);
  clock.advance(1);
  await tick();
  expect(await pending).toBe('ok');
  expect(ran).toBe(true);
});
