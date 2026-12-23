import { lockStatus, retryLock, unlock } from '../lib/tauri/lock';
import type { LockStatus } from '../types';
import { resumeDialogs, suspendDialogs } from './lock-dialogs';
import { keyringBlocked } from './lock-state';
import { validPin } from './pin';

const KEYRING_MESSAGE =
  'El llavero del sistema no responde y la aplicación sigue bloqueada para proteger tus datos. En Linux, comprueba que gnome-keyring o KWallet estén activos y desbloqueados. Después pulsa Reintentar.';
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
  if (status.locked) suspendDialogs();
  else resumeDialogs();
  const form = get<HTMLFormElement>('unlock-form');
  const keyringError = get<HTMLElement>('lock-keyring-error');
  const blocked = keyringBlocked(status);
  form.hidden = blocked;
  keyringError.hidden = !blocked;
  if (!status.locked) {
    if (timer) clearInterval(timer);
    timer = undefined;
    get<HTMLInputElement>('unlock-pin').value = '';
    return;
  }
  if (blocked) {
    if (timer) clearInterval(timer);
    timer = undefined;
    get('unlock-message').textContent = '';
    const message = get('lock-keyring-message');
    if (message.textContent !== KEYRING_MESSAGE) message.textContent = KEYRING_MESSAGE;
    if (wasHidden || !screen.contains(document.activeElement)) {
      get<HTMLButtonElement>('lock-retry').focus();
    }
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
  get('lock-retry').addEventListener('click', () => {
    void retryKeyring();
  });
  window.addEventListener(
    'pagehide',
    () => {
      if (timer) clearInterval(timer);
    },
    { once: true },
  );
}
async function retryKeyring(): Promise<void> {
  if (!native) return;
  const button = get<HTMLButtonElement>('lock-retry');
  if (button.disabled) return;
  button.disabled = true;
  const message = get('lock-keyring-message');
  message.textContent = 'Comprobando el llavero del sistema…';
  try {
    const next = await retryLock();
    onStatus(next);
    if (keyringBlocked(next)) message.textContent = KEYRING_MESSAGE;
  } catch {
    message.textContent =
      'No se pudo acceder al llavero. Inténtalo de nuevo cuando esté disponible.';
  } finally {
    button.disabled = false;
  }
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
      if (!latest.retryAfterSeconds && !keyringBlocked(latest)) {
        get('unlock-message').textContent = 'PIN incorrecto o desbloqueo no disponible.';
      }
    } catch {
      get('unlock-message').textContent = 'No se pudo desbloquear. Inténtalo de nuevo.';
    }
  } finally {
    if (Date.now() >= deadline) button.disabled = false;
  }
}
