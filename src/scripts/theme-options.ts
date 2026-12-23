import { parseTheme, type ThemePreference } from './themes';

/**
 * Conecta las tarjetas de tema de Ajustes: clic, Enter/Espacio nativos y
 * navegación con flechas, Inicio y Fin dentro del grupo `[data-theme-options]`.
 */
export function setupThemeOptions(onSelect: (preference: ThemePreference) => void): void {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-theme-option]')];
  buttons.forEach((button) => {
    button.addEventListener('click', () => {
      onSelect(parseTheme(button.dataset.themeOption ?? null));
    });
  });
  const group = document.querySelector<HTMLElement>('[data-theme-options]');
  if (!group) return;
  group.addEventListener('keydown', (event) => {
    if (!(event instanceof KeyboardEvent)) return;
    if (!['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      return;
    }
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0) return;
    event.preventDefault();
    const offset = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? buttons.length - 1
          : (current + offset + buttons.length) % buttons.length;
    buttons[next]?.focus();
  });
}
