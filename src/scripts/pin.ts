/** A local PIN must match the backend's 4–8 ASCII digit contract. */
export const validPin = (pin: string): boolean => /^[0-9]{4,8}$/.test(pin);

/** Bind onscreen numeric keys while retaining native keyboard and paste support. */
export function setupPinPads(): void {
  document.querySelectorAll<HTMLElement>('[data-pin-pad]').forEach((pad) => {
    const input = pad.querySelector<HTMLInputElement>('[data-pin-input]');
    if (!input) return;
    input.addEventListener('input', () => {
      input.value = input.value.replace(/[^0-9]/g, '').slice(0, 8);
    });
    pad.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLButtonElement>('button');
      if (!button) return;
      if (button.hasAttribute('data-delete')) input.value = input.value.slice(0, -1);
      else if (button.dataset.digit && input.value.length < 8) input.value += button.dataset.digit;
      input.focus();
    });
  });
}
