import { strict as assert } from 'node:assert';
import { mock } from 'bun:test';
import { compileModule } from 'svelte/compiler';

Bun.plugin({ name: 'svelte-runes', setup(build) {
  build.onLoad({ filter: /\.svelte\.ts$/ }, async ({ path }) => {
    const source = new Bun.Transpiler({ loader: 'ts' }).transformSync(await Bun.file(path).text());
    return { contents: compileModule(source, { filename: path.replace(/\.ts$/, '.js'), generate: 'client' }).js.code, loader: 'js' };
  });
} });
Object.assign(globalThis, { window: new EventTarget(), document: { documentElement: { dataset: {} } } });

const resolve = (path: string) => import.meta.resolve(path);
const participants = [
  { jid: '34611000001@s.whatsapp.net', name: 'Ana Torres', phone: '+34 611 00 00 01', role: 'admin' },
  { jid: '34611000002@s.whatsapp.net', name: 'Ana Belén', phone: '+34 611 00 00 02', role: 'member' },
  { jid: '900000000000002@lid', name: 'Luis Vega', role: 'member' },
];
mock.module(resolve('../../src/scripts/people-data.ts'), () => ({
  chatInfoCache: { get: async () => ({ group: { participants } }) },
}));

const { selectConversation } = await import('../../src/scripts/conversation-bus.ts');
const { createMentionComposer } = await import('../../src/scripts/mentions-composer.svelte.ts');

const wait = () => new Promise((resolve) => setTimeout(resolve, 0));
const group = { jid: '120363000000000001@g.us', name: 'Grupo', kind: 'group' as const };

function setup(initial = '') {
  let text = initial;
  let caret = initial.length;
  const area = {
    get value() { return text; },
    get selectionStart() { return caret; },
  } as unknown as HTMLTextAreaElement;
  const mention = createMentionComposer({
    getText: () => text, editing: () => false, getArea: () => area,
    setText: (value, next) => { text = value; caret = next; },
  });
  async function type(value: string, nextCaret = value.length) {
    text = value; caret = nextCaret; mention.input(area); await wait();
  }
  function press(key: string, extra: Record<string, unknown> = {}) {
    let prevented = false;
    const event = { key, isComposing: false, keyCode: 0, preventDefault() { prevented = true; }, ...extra } as unknown as KeyboardEvent;
    const handled = mention.handleKey(event);
    return { handled, prevented };
  }
  return { mention, type, press, text: () => text, caret: () => caret };
}

selectConversation(group);
const a = setup();
await a.type('hola @an');
assert.equal(a.mention.open, true);
assert.deepEqual(a.mention.items.map((m) => m.jid), participants.slice(0, 2).map((m) => m.jid));
assert.equal(a.mention.attrs.role, 'combobox');
assert.equal(a.mention.attrs['aria-expanded'], true);
assert.equal(a.mention.attrs['aria-controls'], a.mention.listboxId);
assert.equal(a.mention.attrs['aria-activedescendant'], `${a.mention.listboxId}-option-0`);
assert.deepEqual(a.press('ArrowDown'), { handled: true, prevented: true });
assert.equal(a.mention.activeIndex, 1);
assert.deepEqual(a.press('ArrowUp'), { handled: true, prevented: true });
assert.equal(a.mention.activeIndex, 0);
assert.deepEqual(a.press('Escape'), { handled: true, prevented: true });
assert.equal(a.mention.open, false);
await a.type('hola @an');
assert.deepEqual(a.press('ArrowDown'), { handled: true, prevented: true });
assert.deepEqual(a.press('Enter'), { handled: true, prevented: true });
assert.equal(a.mention.open, false);
assert.equal(a.text(), 'hola @Ana Belén ');
assert.deepEqual(a.mention.outgoing(), {
  text: 'hola @34611000002 ', mentions: ['34611000002@s.whatsapp.net'],
});

await a.type('@lu');
assert.deepEqual(a.press('Tab'), { handled: true, prevented: true });
assert.equal(a.text(), '@Luis Vega ');
assert.deepEqual(a.mention.outgoing(), { text: '@900000000000002 ', mentions: ['900000000000002@lid'] });
assert.deepEqual(a.press('Enter'), { handled: false, prevented: false });

await a.type('@a');
a.mention.compositionStart();
await a.type('@an');
assert.equal(a.mention.open, false);
assert.equal(a.press('Enter', { isComposing: true }).handled, false);
a.mention.compositionEnd(areaOf(a));
await wait();
assert.equal(a.mention.open, true);
assert.equal(a.press('Enter').handled, true);
assert.equal(a.text(), '@Ana Torres ');

// Cambiar de chat y volver conserva la mención elegida en el borrador.
a.mention.destroy();
const b = setup(a.text());
assert.deepEqual(b.mention.outgoing(), { text: '@34611000001 ', mentions: ['34611000001@s.whatsapp.net'] });
b.mention.destroy();

// En chats directos no hay lista.
selectConversation({ jid: '34611000003@s.whatsapp.net', name: 'Directo', kind: 'direct' });
const direct = setup();
await direct.type('hola @');
assert.equal(direct.mention.open, false);
direct.mention.destroy();

function areaOf(state: ReturnType<typeof setup>) {
  return { get value() { return state.text(); }, get selectionStart() { return state.caret(); } } as unknown as HTMLTextAreaElement;
}
console.log('mentions composer flow passed');
