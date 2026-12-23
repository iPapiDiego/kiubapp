import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { railSection } from '../../src/scripts/sections';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('barra lateral activa según la vista', () => {
  test('Canales y Comunidades tienen su propio ítem activo', () => {
    expect(railSection('communities')).toBe('communities');
    expect(railSection('channels')).toBe('channels');
  });

  test('el resto de secciones conserva su propio ítem', () => {
    for (const section of [
      'chats',
      'archived',
      'calls',
      'status',
      'media',
      'starred',
      'profile',
      'settings',
    ]) {
      expect(railSection(section)).toBe(section);
    }
  });

  test('el shell usa el mapeo y deja un único ítem activo con prioridad a Archivados', () => {
    const shell = read('src/scripts/shell.ts');
    expect(shell).toContain('const activeSection = railSection(currentSection)');
    expect(shell).toContain(
      "? section === 'archived'\n        : section === activeSection;",
    );
    expect(shell.match(/setAttribute\('aria-current', 'page'\)/g)).toHaveLength(1);
    expect(shell).toContain("removeAttribute('aria-current')");
  });

  test('el perfil activo muestra el anillo primary alrededor del avatar', () => {
    const rail = read('src/components/whatsapp/NavRail.astro');
    expect(rail).toContain("#nav-rail [data-section='profile'][aria-current='page']");
    expect(rail).toContain('0 0 0 2px var(--color-primary)');
    expect(rail).toContain(
      'background-color: color-mix(in srgb, var(--color-secondary-container) 90%, transparent)',
    );
    expect(rail).toContain('aria-label="Tu perfil"');
  });
});
