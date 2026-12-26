import { expect, test } from 'bun:test';
import { DraftPersistence } from '../../src/scripts/draft-persistence';
import type { PersistedDraft } from '../../src/lib/tauri/wa-drafts';

const jid = '123@g.us';
const saved: PersistedDraft = { chat_jid: jid, text: 'saved', mentions: [] };
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Lecturas que fallan las primeras `failures` veces, como con el motor ocupado. */
function setup(failures: number) {
  let text = ''; let reads = 0; const writes: string[] = [];
  const service = new DraftPersistence({
    generation: async () => [1, 0],
    read: async () => { reads += 1; if (reads <= failures) throw new Error('slow'); return saved; },
    write: async (_generation, _revision, draft) => { writes.push(draft.text); },
    getText: () => text, setText: (_jid, value) => { text = value; },
    getMentions: () => [], setMentions: () => {},
    isCurrent: () => true, isLocked: () => false, restored: () => {},
  });
  return { service, writes, text: () => text, reads: () => reads };
}

test('a slow read is retried once when the engine connects', async () => {
  const draft = setup(1);
  draft.service.open(jid); await tick();
  draft.service.connected(jid); await tick();
  expect(draft.text()).toBe('saved');
  draft.service.connected(jid); await tick();
  expect(draft.reads()).toBe(2);
  expect(draft.writes).toEqual([]);
});

test('connecting retries only once, reopening the chat reads again', async () => {
  const draft = setup(2);
  draft.service.open(jid); await tick();
  draft.service.connected(jid); await tick();
  draft.service.connected(jid); await tick();
  expect(draft.reads()).toBe(2);
  draft.service.open(jid); await tick();
  expect(draft.text()).toBe('saved');
});

test('what the person typed wins over the retry', async () => {
  const draft = setup(1);
  draft.service.open(jid); await tick();
  draft.service.set(jid, 'typed');
  draft.service.connected(jid); await tick();
  expect(draft.reads()).toBe(1);
  expect(draft.text()).toBe('typed');
  draft.service.dispose();
});

test('an unread draft is not deleted by clearing an empty composer', async () => {
  const slow = setup(1);
  slow.service.open(jid); await tick();
  slow.service.clear(jid); await tick();
  expect(slow.writes).toEqual([]);

  const pending = setup(0);
  pending.service.open(jid);
  pending.service.clear(jid); await tick();
  expect(pending.writes).toEqual([]);

  const known = setup(0);
  known.service.open(jid); await tick();
  known.service.clear(jid); await tick();
  expect(known.writes).toEqual(['']);
});

test('sending typed text still clears the stored draft', async () => {
  const draft = setup(1);
  draft.service.open(jid); await tick();
  draft.service.set(jid, 'typed');
  draft.service.clear(jid); await tick();
  expect(draft.writes).toEqual(['']);
});
