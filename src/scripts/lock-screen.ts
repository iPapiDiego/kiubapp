import { lockStatus, unlock } from '../lib/tauri/lock';
import type { LockStatus } from '../types';
import { validPin } from './pin';

const get = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
let timer: ReturnType<typeof setInterval> | undefined;
let deadline = 0;
let native = false;
let onStatus: (status: LockStatus) => void = () => {};
function tick(): void {
  const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  const submit = get<HTMLButtonElement>('unlock-submit');
  submit.disabled = remaining > 0;
  get('unlock-message').textContent = remaining
    ? `Espera ${remaining} s antes de intentarlo de nuevo.`
    : '';
  if (!remaining && timer) {
    clearInterval(timer);
    timer = undefined;
    get<HTMLInputElement>('unlock-pin').focus();
  }
}
/** Muestra el bloqueo y actualiza la espera entre intentos. */
export function updateLockScreen(status: LockStatus): void {
  const screen = get('lock-screen');
  const wasHidden = screen.hidden;
  screen.hidden = !status.locked;
  get('app-shell').inert = status.locked;
  if (!status.locked) {
    if (timer) clearInterval(timer);
    timer = undefined;
    get<HTMLInputElement>('unlock-pin').value = '';
    return;
  }
  if (wasHidden || !screen.contains(document.activeElement)) {
    get<HTMLInputElement>('unlock-pin').focus();
  }
  if (timer) clearInterval(timer);
  timer = undefined;
  deadline = Date.now() + status.retryAfterSeconds * 1000;
  tick();
  if (status.retryAfterSeconds > 0) timer = setInterval(tick, 1000);
}
/** Conecta el formulario de desbloqueo y limpia su temporizador. */
export function setupLockScreen(
  isNative: boolean,
  applyStatus: (status: LockStatus) => void,
): void {
  native = isNative;
  onStatus = applyStatus;
  get('unlock-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void submitUnlock();
  });
  window.addEventListener(
    'pagehide',
    () => {
      if (timer) clearInterval(timer);
    },
    { once: true },
  );
}
async function submitUnlock(): Promise<void> {
  if (!native || Date.now() < deadline) return;
  const input = get<HTMLInputElement>('unlock-pin');
  if (!validPin(input.value)) {
    get('unlock-message').textContent = 'Introduce entre 4 y 8 dígitos.';
    return;
  }
  const button = get<HTMLButtonElement>('unlock-submit');
  button.disabled = true;
  try {
    onStatus(await unlock(input.value));
  } catch {
    input.value = '';
    try {
      const latest = await lockStatus();
      onStatus(latest);
      if (!latest.retryAfterSeconds)
        get('unlock-message').textContent = 'PIN incorrecto o desbloqueo no disponible.';
    } catch {
      get('unlock-message').textContent = 'No se pudo desbloquear. Inténtalo de nuevo.';
    }
  } finally {
    if (Date.now() >= deadline) button.disabled = false;
  }
}
