import { afterAll, test, expect } from 'bun:test';

const harness = await import('../fixtures/two-panes-step2-harness');
const {
  hooks, mountPanel, cleanup, resetEnvironment, page, chat, wait, flushSync, count, resetLog, bus,
} = harness;

test('controlador: waiting y system silenciosos sin pendingRead ni huecos', async () => {
  resetEnvironment();
  bus.resetConversationPanels(false);
  const panel = mountPanel('left');
  await wait();
  hooks.listImpl = async (jid) => ({
    messages: [
      page('m10', jid, { timestamp: 10 }),
      page('m30', jid, { timestamp: 30 }),
    ],
    next_before: 'antes',
    pinned: null,
  });
  panel.controller.openSelection(chat('a'));
  await wait();
  resetLog();

  panel.events.upsertIncoming(page('w20', 'a', { timestamp: 20, kind: 'waiting', text: null }));
  panel.events.upsertIncoming(page('s40', 'a', { timestamp: 40, kind: 'system', text: 'Aviso' }));
  panel.events.upsertIncoming(page('w5', 'a', { timestamp: 5, kind: 'waiting', text: null }));
  panel.events.applyEdit(page('t25', 'a', { timestamp: 25 }));
  flushSync();
  expect(panel.controller.messages.map((m) => m.id)).toEqual(['m10', 'w20', 'm30', 's40']);
  expect(count('wa:markRead')).toBe(0);
  expect(count('failed:upsert')).toBe(0);

  // El real que sustituye a la espera conserva el sitio y la fecha.
  panel.events.upsertIncoming(page('w20', 'a', { id: 'w20', timestamp: 99, kind: 'text', text: 'real' }));
  flushSync();
  const replaced = panel.controller.messages.find((m) => m.id === 'w20');
  expect(replaced?.timestamp).toBe(20);
  expect(replaced?.kind).toBe('text');
  expect(panel.controller.messages.map((m) => m.id)).toEqual(['m10', 'w20', 'm30', 's40']);

  // Una fila eliminada o vaciada no reaparece por un upsert silencioso tardío.
  panel.events.removeMessage('a', 's40', true);
  panel.events.upsertIncoming(page('s40', 'a', { timestamp: 40, kind: 'system', text: 'Aviso' }));
  panel.events.applyChatCleared?.({ chat_jid: 'a', before: 25 });
  panel.events.upsertIncoming(page('w20', 'a', { timestamp: 20, kind: 'waiting', text: null }));
  flushSync();
  expect(panel.controller.messages.map((m) => m.id)).toEqual(['m30']);
  panel.stop();
  cleanup();
});

afterAll(() => {
  console.log('v2-1d controller silent cases passed');
});
