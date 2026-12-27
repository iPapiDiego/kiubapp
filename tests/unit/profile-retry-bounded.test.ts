/** Perfil: reintento acotado (maxAttempts) y botón Reintentar. */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('perfil con reintentos acotados', () => {
  test('ProfileView y ProfileRailAvatar pasan maxAttempts a retryUntil', () => {
    const view = read('src/components/whatsapp/profile/ProfileView.svelte');
    const info = read('src/components/whatsapp/profile/ProfileInfo.svelte');
    const rail = read('src/components/whatsapp/profile/ProfileRailAvatar.svelte');
    const bounded = (source: string): boolean => /retryUntil\([\s\S]{0,260}maxAttempts:\s*[1-5]/.test(source);
    expect(bounded(view)).toBe(true);
    expect(bounded(rail)).toBe(true);
    expect(view).toContain('onretry');
    expect(info).toContain('Reintentar');
  });
});
