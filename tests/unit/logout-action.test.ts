import { describe, expect, test } from 'bun:test';
import { logoutErrorMessage, runLogout } from '../../src/scripts/logout-action';

const fakeButton = () => ({ disabled: false, textContent: 'Cerrar sesión' as string | null });

describe('cierre de sesión en la interfaz', () => {
  test('dos pulsaciones lanzan un solo cierre y el botón avisa', async () => {
    const button = fakeButton();
    let calls = 0;
    let finish = (_: { cleared: boolean }) => {};
    const invoke = () => {
      calls += 1;
      return new Promise<{ cleared: boolean }>((resolve) => { finish = resolve; });
    };
    const first = runLogout(button, invoke);
    const second = runLogout(button, invoke);
    expect(button.textContent).toBe('Cerrando sesión…');
    expect(button.disabled).toBe(true);
    finish({ cleared: true });
    expect(await first).toBe('Sesión y datos locales eliminados.');
    expect(await second).toBeNull();
    expect(calls).toBe(1);
    expect(button.textContent).toBe('Cerrar sesión');
    expect(button.disabled).toBe(false);
  });

  test('cancelar y fallar dicen lo que pasó y permiten repetir', async () => {
    const button = fakeButton();
    expect(await runLogout(button, async () => ({ cleared: false }))).toBe('Operación cancelada.');
    const cause = 'No se pudieron borrar los datos de este equipo.';
    expect(await runLogout(button, () => Promise.reject(cause))).toBe(cause);
    expect(button.disabled).toBe(false);
  });

  test('un error sin texto da un mensaje genérico', () => {
    expect(logoutErrorMessage(new Error('x'))).toBe('No se pudo cerrar la sesión.');
  });
});
