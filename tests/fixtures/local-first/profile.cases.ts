/** el avatar del perfil no reintenta sin tope. */
import { afterEach, describe, expect, test } from 'bun:test';
import '../two-panes-ui/mount';
import { compileComponent } from '../svelte-script-harness';

const DUMMY = 'data:text/javascript,export default function Dummy(){}';
const dataUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
const probe = { calls: 0, ready: null as null | (() => void) };
(globalThis as unknown as { __profileProbe: typeof probe }).__profileProbe = probe;

const component = await compileComponent<Record<string, never>>(
  'src/components/whatsapp/profile/ProfileRailAvatar.svelte',
  'null',
  {
    '../../../scripts/f5-data': dataUrl(`
      export function loadProfile() {
        globalThis.__profileProbe.calls += 1;
        return Promise.reject(new Error('offline'));
      }
      export function onProfileUpdate() { return () => {}; }
      export function whenShellReady(load) {
        globalThis.__profileProbe.ready = load;
        load();
        return () => {};
      }
    `),
    '../../../scripts/media-data': dataUrl('export const isShellReady = () => true;'),
    '../../../scripts/account-reset': dataUrl('export const onAccountChange = () => () => {};'),
    './ProfileAvatar.svelte': DUMMY,
  },
);

let view: { stop(): void } | null = null;
afterEach(() => { view?.stop(); view = null; });

describe('perfil acotado', () => {
  test('un fallo reintenta una vez y se detiene; al volver a estar listo vuelve a intentarlo acotado', async () => {
    const mounted = component({});
    view = mounted;
    await new Promise((done) => setTimeout(done, 260));
    expect(probe.calls).toBe(2);
    await new Promise((done) => setTimeout(done, 300));
    expect(probe.calls).toBe(2);
    probe.ready?.();
    await new Promise((done) => setTimeout(done, 260));
    expect(probe.calls).toBe(4);
    await new Promise((done) => setTimeout(done, 200));
    expect(probe.calls).toBe(4);
  });
});
