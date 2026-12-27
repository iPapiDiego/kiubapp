/** Comunidades local-first y perfil con reintento acotado (proceso aislado). */
import { describe, expect, test } from 'bun:test';
import { fileURLToPath } from 'node:url';
import { communityListSummary, communityMeta } from '../../src/scripts/communities-logic';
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

describe('comunidades · perfil', () => {
  test('el aviso de error va debajo del título para no mover la cabecera', () => {
    const list = readFileSync(new URL('../../src/components/whatsapp/communities/CommunitiesList.svelte', import.meta.url), 'utf8');
    const view = readFileSync(new URL('../../src/components/whatsapp/communities/CommunitiesView.svelte', import.meta.url), 'utf8');
    const headerEnd = list.indexOf('</header>');
    const notice = list.indexOf('data-error-notice');
    const scroll = list.indexOf('scrollbar-overlay');
    expect(headerEnd).toBeGreaterThan(-1);
    expect(notice).toBeGreaterThan(headerEnd);
    expect(notice).toBeLessThan(scroll);
    expect(list).toContain('Reintentar');
    expect(view).toContain('noticeClass={errorNoticeClass}');
    expect(view).toContain("const errorNoticeClass = 'glass-bar");
    expect(view).toContain('onretry');
  });

  test('local al instante, completa sin perder selección, sin red y reintentos acotados', () => {
    expect(run('./tests/fixtures/local-first/communities.cases.ts')).toBe('');
  }, 70_000);

  test('el avatar del perfil no reintenta sin tope', () => {
    expect(run('./tests/fixtures/local-first/profile.cases.ts')).toBe('');
  }, 70_000);
});

describe('recuentos desconocidos', () => {
  const local = {
    jid: 'c1', name: 'Local', avatar_available: null, member_count: null,
    groups: [
      { jid: 'g1', name: 'Avisos', last: null, is_announcement: true },
      { jid: 'g2', name: 'Charlas', last: null, is_announcement: false },
    ],
  };
  test('no se pinta «0 miembros» ni «0 participantes» cuando el recuento es null', () => {
    expect(communityListSummary(local)).toBe('Avisos · 2 grupos');
    expect(communityMeta(local)).toBe('Comunidad · 2 grupos');
    expect(communityListSummary({ ...local, member_count: 18 })).toBe('Avisos · 2 grupos · 18 miembros');
    expect(communityMeta({ ...local, member_count: 1 })).toBe('Comunidad · 1 participante · 2 grupos');
  });
});

