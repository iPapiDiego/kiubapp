import { describe, expect, test } from 'bun:test';
import {
  demoQrDataUrl,
  profileAboutError,
  profileChanged,
  profileDraft,
  profileNameError,
} from '../../src/scripts/profile-logic';

describe('lógica de Mi perfil', () => {
  const profile = {
    name: 'Alex Mendoza',
    about: 'Diseñando interfaces',
    phone_formatted: '+34 612 489 310',
    avatar: null,
  };

  test('valida nombre entre 1 y 25 caracteres', () => {
    expect(profileNameError('Alex Mendoza')).toBe('');
    expect(profileNameError('A')).toBe('');
    expect(profileNameError('x'.repeat(25))).toBe('');
    expect(profileNameError('   ')).not.toBe('');
    expect(profileNameError('x'.repeat(26))).not.toBe('');
  });

  test('valida información hasta 139 caracteres', () => {
    expect(profileAboutError('')).toBe('');
    expect(profileAboutError('x'.repeat(139))).toBe('');
    expect(profileAboutError('x'.repeat(140))).not.toBe('');
  });

  test('detecta cambios y copia el borrador', () => {
    const draft = profileDraft(profile);
    expect(profileChanged(profile, draft.name, draft.about)).toBe(false);
    expect(profileChanged(profile, 'Otro nombre', draft.about)).toBe(true);
    expect(profileChanged(profile, draft.name, 'Otra info')).toBe(true);
  });

  test('el QR demo es un SVG local determinista', () => {
    const first = demoQrDataUrl(7);
    expect(first.startsWith('data:image/svg+xml')).toBe(true);
    expect(demoQrDataUrl(7)).toBe(first);
    expect(demoQrDataUrl(8)).not.toBe(first);
  });
});
