/** Fotos de perfil: evento global, suscriptores, memoria y ahorro (proceso aislado). */
import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

function run(file: string): string {
  const result = Bun.spawnSync([process.execPath, 'test', file], {
    cwd: ROOT, stdout: 'pipe', stderr: 'pipe', timeout: 60_000,
  });
  if (result.exitCode === 0) return '';
  return (result.stderr.toString() + result.stdout.toString()).split('\n')
    .filter((line) => /^(\(fail\)|error|TypeError| *\d+ (pass|fail))/.test(line)).join('\n')
    || 'el proceso falló';
}

describe('fotos de perfil', () => {
  test('cabecera, información, miembros, llamadas y estados se suscriben para sobrevivir al ahorro', () => {
    const subscribed = [
      'src/components/whatsapp/ChatRow.svelte',
      'src/components/whatsapp/conversation/ConversationPane.svelte',
      'src/components/whatsapp/info/MemberRow.svelte',
      'src/components/whatsapp/info/ChatInfoPanel.svelte',
      'src/components/whatsapp/info/PersonCard.svelte',
      'src/components/whatsapp/calls/CallAvatar.svelte',
      'src/components/whatsapp/status/StatusRow.svelte',
      'src/components/whatsapp/status/StatusViewer.svelte',
    ];
    for (const file of subscribed) {
      const source = readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');
      expect(source.includes('subscribeChatAvatar') || source.includes('loadPanelPhoto')).toBe(true);
    }
  });

  test('un oyente global, refresco por JID sin parpadeo, limpieza de memoria y componentes', () => {
    expect(run('./tests/fixtures/local-first/avatar.cases.ts')).toBe('');
  }, 70_000);
});
