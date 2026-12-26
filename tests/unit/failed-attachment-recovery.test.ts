import { expect, test } from 'bun:test';
import { FailedRecovery } from '../../src/scripts/failed-attachment-recovery';

test('ignores responses from another chat, a lock, or a prior account', async () => {
  for (const transition of ['chat', 'lock', 'account'] as const) {
    let current = 'a'; let locked = false; let applied = 0;
    let resolve!: (value: string[]) => void;
    const recovery = new FailedRecovery<string>({
      load: () => new Promise((done) => { resolve = done; }),
      isCurrent: (jid) => current === jid, locked: () => locked,
      apply: () => { applied++; },
    });
    const pending = recovery.open('a');
    if (transition === 'chat') current = 'b';
    if (transition === 'lock') locked = true;
    if (transition === 'account') recovery.invalidate();
    resolve(['synthetic']); await pending;
    expect(applied).toBe(0);
  }
});

test('only the most recent load for the same chat is applied', async () => {
  const finish: Array<(value: string[]) => void> = []; const applied: string[] = [];
  const recovery = new FailedRecovery<string>({ load: () => new Promise((resolve) => finish.push(resolve)), isCurrent: () => true, locked: () => false, apply: (_jid, items) => applied.push(...items) });
  const old = recovery.open('a'); const current = recovery.open('a');
  finish[1]!(['new']); await current; finish[0]!(['old']); await old;
  expect(applied).toEqual(['new']);
});

test('a recovered failure preserves mentioned people', async () => {
  const { recoveredAttachmentMessage } = await import('../../src/scripts/failed-attachment-ui');
  const result = recoveredAttachmentMessage({ client_id:'a4d278af-4338-4c13-9861-8902f7d0f40e', chat_jid:'123@g.us', kind:'document', name:'test.pdf', size:1, caption:'hola @12345', reply_to:null, created_at:1, mentions:['12345@s.whatsapp.net'] });
  expect(result.caption).toBe('hola @12345');
});
