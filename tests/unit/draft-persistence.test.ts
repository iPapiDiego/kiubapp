import { describe, expect, test } from 'bun:test';
import { DraftPersistence } from '../../src/scripts/draft-persistence';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('draft persistence', () => {
  test('a late read does not replace text typed after opening', async () => {
    let finish!: (value: { chat_jid: string; text: string; mentions: [] } | null) => void;
    const visible = new Map<string, string>();
    const service = new DraftPersistence({
      generation: async () => [7, 0],
      read: () => new Promise((resolve) => { finish = resolve; }),
      write: async () => {},
      getText: (jid) => visible.get(jid) ?? '',
      setText: (jid, text) => { visible.set(jid, text); },
      getMentions: () => [], setMentions: () => {},
      isCurrent: () => true, isLocked: () => false, restored: () => {},
    });
    await service.start();
    service.open('123@g.us');
    await tick();
    service.set('123@g.us', 'new');
    finish({ chat_jid: '123@g.us', text: 'old', mentions: [] });
    await tick();
    expect(visible.get('123@g.us')).toBe('new');
    service.dispose();
  });

  test('a read finishing after lock never restores private text', async () => {
    let locked = false; let restored = false;
    let finish!: (draft: { chat_jid: string; text: string; mentions: [] }) => void;
    const service = new DraftPersistence({
      generation: async () => [1, 0], read: () => new Promise((resolve) => { finish = resolve; }),
      write: async () => {}, getText: () => '', setText: () => { restored = true; },
      getMentions: () => [], setMentions: () => { restored = true; },
      isCurrent: () => true, isLocked: () => locked, restored: () => { restored = true; },
    });
    await service.start(); service.open('123@g.us'); await tick();
    locked = true; service.reset(); finish({ chat_jid: '123@g.us', text: 'private', mentions: [] });
    await tick(); expect(restored).toBe(false); service.dispose();
  });

  test('a delayed save has a lower revision than a later clear', async () => {
    const revisions: Array<[number, string]> = [];
    let text = '';
    const service = new DraftPersistence({
      generation: async () => [1, 10], read: async () => null,
      write: async (_generation, revision, draft) => { revisions.push([revision, draft.text]); },
      getText: () => text, setText: (_jid, value) => { text = value; },
      getMentions: () => [], setMentions: () => {}, isCurrent: () => true, isLocked: () => false, restored: () => {},
    });
    await service.start();
    service.set('123@g.us', 'old');
    service.flush('123@g.us');
    service.clear('123@g.us');
    expect(revisions.map((entry) => entry[1])).toEqual(['old', '']);
    expect(revisions[1]![0]).toBeGreaterThan(revisions[0]![0]);
    service.dispose();
  });

  test('switching chat forces a save even after the short frontend delay', async () => {
    const writes: boolean[] = []; let text = '';
    const service = new DraftPersistence({
      generation: async () => [1, 0], read: async () => null,
      write: async (_generation, _revision, _draft, immediate) => { writes.push(immediate); },
      getText: () => text, setText: (_jid, value) => { text = value; },
      getMentions: () => [], setMentions: () => {}, isCurrent: () => true, isLocked: () => false, restored: () => {},
    });
    await service.start(); service.set('123@g.us', 'draft');
    await new Promise((resolve) => setTimeout(resolve, 170));
    service.flush('123@g.us');
    expect(writes).toEqual([false, true]);
    service.dispose();
  });

  test('exit flushes pending input and account reset discards it', async () => {
    const writes: string[] = [];
    let text = '';
    const host = {
      generation: async (): Promise<[number, number]> => [1, 0], read: async () => null,
      write: async (_generation: number, _revision: number, draft: { text: string }) => { writes.push(draft.text); },
      getText: () => text, setText: (_jid: string, value: string) => { text = value; },
      getMentions: () => [], setMentions: () => {}, isCurrent: () => true, isLocked: () => false, restored: () => {},
    };
    const reset = new DraftPersistence(host);
    await reset.start(); reset.set('123@g.us', 'old account'); reset.reset(); reset.dispose();
    expect(writes).toEqual([]);
    const exit = new DraftPersistence(host);
    await exit.start(); exit.set('123@g.us', 'pending'); exit.dispose();
    expect(writes).toEqual(['pending']);
  });

  test('clearing sends a newer revision than an earlier queued save', async () => {
    const writes: Array<{ revision: number; text: string }> = [];
    const service = new DraftPersistence({
      generation: async () => [1, 0], read: async () => null,
      write: async (_generation, revision, draft) => { writes.push({ revision, text: draft.text }); },
      getText: () => '', setText: () => {}, getMentions: () => [], setMentions: () => {},
      isCurrent: () => true, isLocked: () => false, restored: () => {},
    });
    await service.start();
    service.set('123@g.us', 'old');
    service.clear('123@g.us');
    await tick();
    expect(writes).toHaveLength(1);
    expect(writes[0]?.text).toBe('');
    service.dispose();
  });
});

test('the in-memory text store evicts the oldest of 501 drafts', async () => {
  const { DraftStore } = await import('../../src/scripts/conversation-logic');
  const store = new DraftStore();
  for (let i = 0; i < 501; i++) store.set(String(i), 'draft');
  expect(store.size()).toBe(500);
  expect(store.get('0')).toBe('');
  expect(store.get('500')).toBe('draft');
});
