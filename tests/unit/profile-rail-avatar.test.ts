import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

describe('foto de perfil en la barra lateral', () => {
  test('el botón de perfil conserva tamaño, borde y estado activo de la barra', () => {
    const rail = read('src/components/whatsapp/NavRail.astro');
    const button = rail.slice(rail.indexOf('data-section="profile"'));
    expect(button).toContain('aria-label="Tu perfil"');
    expect(button).toContain('rail-item');
    expect(button).toContain('h-10 w-10');
    expect(button).toContain('overflow-hidden');
    expect(button).toContain('border-2 border-glass-specular');
    expect(button).toContain('active:scale-95');
    expect(button).toContain('<ProfileRailAvatar client:load />');
    expect(button).not.toContain('>YO<');
  });

  test('el avatar de la barra reutiliza la carga y el evento ya existentes', () => {
    const loader = read('src/components/whatsapp/profile/ProfileRailAvatar.svelte');
    expect(loader).toContain("from '../../../scripts/f5-data'");
    expect(loader).toContain('loadProfile');
    expect(loader).toContain('onProfileUpdate');
    expect(loader).toContain('whenShellReady');
    expect(loader).toContain('isShellReady');
    expect(loader).toContain('retryUntil');
    expect(loader).toContain('ProfileAvatar');
    expect(loader).not.toContain('waProfileGet');
    expect(loader).not.toContain('invoke(');
  });

  test('el avatar muestra la foto circular y cae a «YO» si falta o falla', () => {
    const avatar = read('src/components/whatsapp/profile/ProfileAvatar.svelte');
    expect(avatar).toContain('{#if avatar && failedSrc !== avatar}');
    expect(avatar).toContain('alt=""');
    expect(avatar).toContain('object-cover');
    expect(avatar).toContain('onerror');
    expect(avatar).toContain('failedSrc = avatar');
    expect(avatar).toContain('aria-hidden="true" data-private>YO</span>');
  });

  test('Perfil comparte el mismo componente de avatar', () => {
    const aside = read('src/components/whatsapp/profile/ProfileAside.svelte');
    expect(aside).toContain("import ProfileAvatar from './ProfileAvatar.svelte'");
    expect(aside).toContain('<ProfileAvatar avatar={profile.avatar} />');
    expect(aside).not.toContain('<span aria-hidden="true">YO</span>');
  });
});
