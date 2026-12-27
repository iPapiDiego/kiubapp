import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { compileComponent, settle, type Mounted } from '../fixtures/svelte-script-harness';

// Tope: un efecto en bucle falla la aserción en vez de colgar la suite.
const CAP = 20;
type Resolver = (value: string | null) => void;
let loads: { id: string; resolve: Resolver }[] = [];
let automatic: string | null = null;

const scope = globalThis as unknown as { __linkCardLoad?: (id: string) => Promise<string | null> };
const STUB = `data:text/javascript,export const loadThumbnail = (native, message) => globalThis.__linkCardLoad(message.id);`;

interface Props { message: { id: string; chat_jid: string }; link: Record<string, unknown> }
const link = (title = 'Título') => ({
  url: 'https://example.com/a', domain: 'example.com', title, description: '', has_thumb: true,
});
const props = (id = 'A', title?: string): Props => ({ message: { id, chat_jid: '1@s.whatsapp.net' }, link: link(title) });

let mount: (value: Props) => Mounted<Props>;
beforeAll(async () => {
  mount = await compileComponent<Props>(
    'src/components/whatsapp/conversation/LinkCard.svelte', 'thumb',
    { '../../../scripts/conversation-media': STUB },
  );
});
beforeEach(() => {
  loads = [];
  automatic = null;
  scope.__linkCardLoad = (id) => {
    if (loads.length >= CAP) return new Promise(() => {});
    let resolve!: Resolver;
    const task = new Promise<string | null>((done) => { resolve = done; });
    loads.push({ id, resolve });
    if (automatic) resolve(automatic);
    return task;
  };
});
afterAll(() => { delete scope.__linkCardLoad; });

describe('miniatura asíncrona de LinkCard', () => {
  test('se carga una sola vez y el efecto se detiene', async () => {
    automatic = 'data:image/jpeg;base64,AAAA';
    const card = mount(props());
    for (let i = 0; i < 5; i++) await settle();
    card.stop();
    expect(loads.length).toBe(1);
  });

  test('la imagen cargada se conserva', async () => {
    const card = mount(props());
    loads[0]!.resolve('data:image/jpeg;base64,AAAA');
    await settle();
    expect(card.read()).toBe('data:image/jpeg;base64,AAAA');
    card.stop();
  });

  test('una reacción o un acuse no vuelve a cargarla', async () => {
    const card = mount(props());
    loads[0]!.resolve('data:image/jpeg;base64,AAAA');
    await settle();
    card.set(props());
    await settle();
    expect(loads.length).toBe(1);
    expect(card.read()).toBe('data:image/jpeg;base64,AAAA');
    card.stop();
  });

  test('al cambiar de mensaje se descarta la anterior', async () => {
    const card = mount(props('A'));
    card.set(props('B'));
    await settle();
    expect(loads.map((load) => load.id)).toEqual(['A', 'B']);
    loads[1]!.resolve('data:image/jpeg;base64,BBBB');
    await settle();
    loads[0]!.resolve('data:image/jpeg;base64,AAAA');
    await settle();
    expect(card.read()).toBe('data:image/jpeg;base64,BBBB');
    card.stop();
  });

  test('la miniatura anterior no se ve mientras llega la del mensaje nuevo', async () => {
    const card = mount(props('A'));
    loads[0]!.resolve('data:image/jpeg;base64,AAAA');
    await settle();
    card.set(props('B'));
    await settle();
    expect(card.read()).toBeNull();
    card.stop();
  });
});
