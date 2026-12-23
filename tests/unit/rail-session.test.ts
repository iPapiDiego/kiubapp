import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('barra lateral sin sesión o bloqueada', () => {
  test('desactiva las secciones no usables, deja Ajustes y oculta contadores', () => {
    const shell = read('src/scripts/shell.ts');
    expect(shell).toContain('function railUsable()');
    expect(shell).toContain("data.locked === 'false' && canShowData(data.waState)");
    expect(shell).toContain('function syncRailAvailability()');
    expect(shell).toContain("button.dataset.section !== 'settings'");
    expect(shell).toContain('button.disabled = disabled');
    expect(shell).toContain("button.setAttribute('aria-disabled', 'true')");
    expect(shell).toContain("rail.querySelectorAll<HTMLElement>('[id^=\"rail-\"]')");
    expect(shell).toContain('badge.hidden = true');
    expect(shell).toContain('syncRailAvailability();');
    expect(shell).toContain("if (!railUsable() && targetSection !== 'settings') return;");
    expect(shell).toContain('paintRailBadge(badge, count, railUsable())');
    expect(shell).toContain('railBadgeCounts');
  });

  test('los botones deshabilitados se ven apagados y el perfil también', () => {
    const item = read('src/components/whatsapp/NavRailItem.astro');
    const rail = read('src/components/whatsapp/NavRail.astro');
    expect(item).toContain('disabled:opacity-40');
    expect(rail).toContain('disabled:opacity-40');
  });
});
