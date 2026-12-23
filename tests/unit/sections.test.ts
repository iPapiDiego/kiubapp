import { describe, expect, test } from 'bun:test';
import { sectionLabels, sectionView } from '../../src/scripts/sections';

describe('secciones locales del shell', () => {
  test('Canales, Comunidades y el resto muestran el contenido', () => {
    expect(sectionView('chats')).toEqual({ kind: 'content', label: 'Chats' });
    expect(sectionView('settings')).toEqual({ kind: 'settings', label: 'Ajustes' });
    expect(sectionView('media')).toEqual({ kind: 'content', label: 'Galería' });
    expect(sectionView('starred')).toEqual({ kind: 'content', label: 'Destacados' });
    expect(sectionView('profile')).toEqual({ kind: 'content', label: 'Perfil' });
    expect(sectionView('calls')).toEqual({ kind: 'content', label: 'Llamadas' });
    expect(sectionView('status')).toEqual({ kind: 'content', label: 'Estados' });
    expect(sectionView('channels')).toEqual({ kind: 'content', label: 'Canales' });
    expect(sectionView('communities')).toEqual({ kind: 'content', label: 'Comunidades' });
  });

  test('las demás secciones muestran Próximamente con su nombre', () => {
    const comingSoon = [
      'archived',
    ] as const;
    for (const section of comingSoon) {
      expect(sectionView(section)).toEqual({
        kind: 'coming-soon',
        label: sectionLabels[section],
      });
    }
    expect(sectionLabels.calls).toBe('Llamadas');
    expect(sectionLabels.media).toBe('Galería');
    expect(sectionLabels.profile).toBe('Perfil');
  });

  test('una sección desconocida no rompe la navegación', () => {
    expect(sectionView('desconocida')).toEqual({ kind: 'content', label: null });
  });
});
