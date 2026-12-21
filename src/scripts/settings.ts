import { clearAppCache, getAppInfo, logoutAndClearData } from '../lib/tauri/app';
import { changePin, disablePin, enablePin, lockNow, setLockTimeout } from '../lib/tauri/lock';
import type { LockStatus } from '../types';
import { validPin } from './pin';

const get = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
let status: LockStatus = { enabled: false, locked: false, timeoutMinutes: 5, retryAfterSeconds: 0 };
type Mode = 'enable' | 'change' | 'disable';
let mode: Mode = 'enable';
let step = 0;
let first = '';
let old = '';
let applyStatus: (status: LockStatus) => void = () => {};

/** Refleja el estado actual del bloqueo en los controles. */
export function updateSettings(next: LockStatus): void {
  status = next;
  get<HTMLButtonElement>('pin-toggle').setAttribute('aria-checked', String(next.enabled));
  get<HTMLButtonElement>('pin-change').disabled = !next.enabled;
  get<HTMLButtonElement>('lock-now').disabled = !next.enabled;
  get<HTMLSelectElement>('lock-timeout').disabled = !next.enabled;
  get<HTMLSelectElement>('lock-timeout').value = String(next.timeoutMinutes);
}
function promptPin(): void {
  const dialog = get<HTMLDialogElement>('pin-dialog');
  const input = get<HTMLInputElement>('settings-pin');
  const title =
    mode === 'disable'
      ? 'Introduce tu PIN actual'
      : mode === 'change' && step === 0
        ? 'Introduce tu PIN actual'
        : step === (mode === 'change' ? 2 : 1)
          ? 'Confirma tu nuevo PIN'
          : 'Elige un PIN';
  get('pin-dialog-title').textContent = title;
  input.value = '';
  get('pin-dialog-error').textContent = '';
  if (!dialog.open) dialog.showModal();
  input.focus();
}
function openPin(next: Mode): void {
  mode = next;
  step = 0;
  first = '';
  old = '';
  promptPin();
}
function closePin(): void {
  first = '';
  old = '';
  get<HTMLInputElement>('settings-pin').value = '';
  get<HTMLDialogElement>('pin-dialog').close();
}
/** Conecta los controles locales con los comandos nativos. */
export function setupSettings(native: boolean, onStatus: (status: LockStatus) => void): void {
  applyStatus = onStatus;
  updateSettings(status);
  if (!native) {
    get('lock-settings-message').textContent = 'Disponible en la aplicación de escritorio.';
    ['pin-toggle', 'pin-change', 'lock-now', 'lock-timeout', 'clear-cache', 'logout'].forEach(
      (id) => {
        get<HTMLButtonElement>(id).disabled = true;
      },
    );
    return;
  }
  void getAppInfo()
    .then((info) => {
      get('app-version').textContent = `${info.name} · ${info.version}`;
    })
    .catch(() => {
      get('app-version').textContent = 'Versión no disponible';
    });
  get('pin-toggle').addEventListener('click', () => openPin(status.enabled ? 'disable' : 'enable'));
  get('pin-change').addEventListener('click', () => openPin('change'));
  get('pin-cancel').addEventListener('click', closePin);
  get<HTMLDialogElement>('pin-dialog').addEventListener('cancel', () => {
    first = '';
    old = '';
    get<HTMLInputElement>('settings-pin').value = '';
  });
  get('pin-form').addEventListener('submit', (event) => {
    event.preventDefault();
    void submitPin();
  });
  get<HTMLSelectElement>('lock-timeout').addEventListener('change', async (event) => {
    try {
      applyStatus(await setLockTimeout(Number((event.target as HTMLSelectElement).value)));
      get('lock-settings-message').textContent = '';
    } catch {
      get<HTMLSelectElement>('lock-timeout').value = String(status.timeoutMinutes);
      get('lock-settings-message').textContent = 'No se pudo actualizar el tiempo de bloqueo.';
    }
  });
  get('lock-now').addEventListener('click', async () => {
    try {
      applyStatus(await lockNow());
    } catch {
      get('lock-settings-message').textContent = 'No se pudo bloquear la aplicación.';
    }
  });
  get('clear-cache').addEventListener('click', async () => {
    try {
      await clearAppCache();
      get('data-message').textContent = 'Caché limpiada correctamente.';
    } catch {
      get('data-message').textContent = 'No se pudo limpiar la caché.';
    }
  });
  get('logout').addEventListener('click', async () => {
    try {
      const result = await logoutAndClearData();
      get('data-message').textContent = result.cleared
        ? 'Sesión y datos locales eliminados.'
        : 'Operación cancelada.';
    } catch {
      get('data-message').textContent = 'No se pudieron eliminar los datos locales.';
    }
  });
}
async function submitPin(): Promise<void> {
  const input = get<HTMLInputElement>('settings-pin');
  const pin = input.value;
  if (!validPin(pin)) {
    get('pin-dialog-error').textContent = 'Introduce entre 4 y 8 dígitos.';
    return;
  }
  if (mode === 'change' && step === 0) {
    old = pin;
    step++;
    promptPin();
    return;
  }
  if (mode !== 'disable' && step === (mode === 'change' ? 1 : 0)) {
    first = pin;
    step++;
    promptPin();
    return;
  }
  if (mode !== 'disable' && pin !== first) {
    get('pin-dialog-error').textContent = 'Los PIN no coinciden. Inténtalo de nuevo.';
    input.value = '';
    input.focus();
    return;
  }
  const submit =
    get<HTMLButtonElement>('pin-form').querySelector<HTMLButtonElement>('[type=submit]')!;
  submit.disabled = true;
  try {
    const next =
      mode === 'disable'
        ? await disablePin(pin)
        : mode === 'change'
          ? await changePin(old, pin)
          : await enablePin(pin);
    closePin();
    applyStatus(next);
    get('lock-settings-message').textContent = '';
  } catch {
    get('pin-dialog-error').textContent =
      'No se pudo completar la operación. Comprueba el PIN e inténtalo de nuevo.';
    input.value = '';
    input.focus();
  } finally {
    submit.disabled = false;
  }
}
