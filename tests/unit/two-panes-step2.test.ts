/**
 * 3e-2 · paso 2: dos controladores sin interfaz. Riesgos 1 a 8 del paso:
 * acciones con jid capturado, recursos compartidos, mismo chat, leídos,
 * bloqueo/cuenta, escuchas globales, llamadas visibles y listas.
 * Cada grupo corre en su propio proceso para aislar los dobles de IPC.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ConversationCache, trimWhileSaving } from '../../src/scripts/conversation-cache';
import { createConversationDrafts } from '../../src/scripts/conversation-drafts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function run(name: string): { code: number; failures: string } {
  const result = Bun.spawnSync(
    [process.execPath, 'test', `./tests/fixtures/two-panes-step2-cases/${name}.cases.ts`],
    { cwd: ROOT, stdout: 'pipe', stderr: 'pipe', timeout: 30_000 },
  );
  const output = result.stderr.toString() + result.stdout.toString();
  const failures = output.split('\n')
    .filter((line) => /^(\(fail\)|error|TypeError| *\d+ (pass|fail))/.test(line)).join('\n');
  return { code: result.exitCode ?? 1, failures };
}

describe('3e-2 · dos controladores, sin interfaz', () => {
  for (const [name, title] of [
    ['controller', 'riesgos 1 a 5, 7 y 8: controladores, recursos compartidos, leídos, bloqueo y listas'],
    ['media', 'riesgo 6: escuchas globales y archivos soltados'],
    ['lists', 'riesgo 3: la lista real no roba el panel activo al cambiar sus datos'],
    ['channels-demo', 'riesgo 8: Canales en demo con un panel sigue abriendo el primer canal'],
    ['communities-demo', 'riesgo 8: Comunidades en demo con un panel sigue abriendo el primer grupo'],
  ] as const) {
    test(title, () => {
      const result = run(name);
      expect(result.code === 0 ? '' : result.failures).toBe('');
    }, 40_000);
  }

  test('el ahorro conserva los dos chats abiertos y respeta la baja del último panel', () => {
    const cache = new ConversationCache();
    const entry = (id: string) => ({ messages: [{ id } as never], nextBefore: null });
    cache.set('a', entry('a')); cache.set('b', entry('b')); cache.set('c', entry('c'));
    let listener: ((saving: boolean) => void) | null = null;
    let jids: (string | null)[] = ['a', 'b'];
    const stop = trimWhileSaving(cache, () => jids, (fn) => { listener = fn; return () => { listener = null; }; });
    listener!(true);
    expect(cache.size).toBe(2);
    expect(cache.get('a')?.messages[0]?.id).toBe('a');
    expect(cache.get('b')?.messages[0]?.id).toBe('b');
    expect(cache.get('c')).toBeNull();
    jids = ['b', null];
    listener!(true);
    expect(cache.size).toBe(1);
    expect(cache.get('b')?.messages[0]?.id).toBe('b');
    stop();
    expect(listener).toBeNull();
  });

  test('mover un borrador de LID a número conserva el texto', () => {
    const drafts = createConversationDrafts(false, () => true, () => false);
    drafts.set('111@lid', 'borrador con ñ');
    drafts.move('111@lid', '222@s.whatsapp.net');
    expect(drafts.get('222@s.whatsapp.net')).toBe('borrador con ñ');
    expect(drafts.get('111@lid')).toBe('');
  });

  test('las listas siguen al panel activo sin reabrir su chat', () => {
    const read = (path: string): string => readFileSync(`${ROOT}/${path}`, 'utf8');
    for (const path of [
      'src/components/whatsapp/ChatListPane.svelte',
      'src/components/whatsapp/channels/ChannelsPane.svelte',
      'src/components/whatsapp/communities/CommunitiesView.svelte',
    ]) {
      const source = read(path);
      expect(source).toContain('onConversationChange');
      expect(source).toContain('currentConversation');
    }
    expect(read('src/components/whatsapp/ChatListPane.svelte')).toContain('reconcileOpenPanels');
    // «Abrir al lado» sigue oculto: solo existe la función del bus, sin interfaz.
    const ui = [
      'src/components/whatsapp/ChatMenuHost.svelte',
      'src/components/whatsapp/ChatRow.svelte',
      'src/components/whatsapp/command/CommandPalette.svelte',
    ].map((path) => { try { return read(path); } catch { return ''; } }).join('\n');
    expect(ui.toLowerCase()).not.toContain('abrir al lado');
  });
});
