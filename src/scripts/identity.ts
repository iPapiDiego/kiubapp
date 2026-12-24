/** Muestra el nombre elegido y maneja la tarjeta «Nombre e icono» de Ajustes. */
import {
  identityGet,
  identityPickIcon,
  identityReset,
  identitySetIcon,
  identitySetName,
  onIdentityChanged,
} from '../lib/tauri/identity';
import type { AppIdentity } from '../types/identity';
import { customIconUrl, nameError } from './identity-logic';

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T | null;

function show(identity: AppIdentity): void {
  document.title = identity.name;
  for (const node of document.querySelectorAll('[data-app-name], [data-app-name-row] h3')) node.textContent = identity.name;
  const input = byId<HTMLInputElement>('identity-name');
  if (input && document.activeElement !== input) input.value = identity.name;
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-identity-icon]')) {
    button.setAttribute('aria-pressed', String(button.dataset.identityIcon === identity.icon));
  }
  const url = customIconUrl(identity.customIcon);
  const custom = byId<HTMLImageElement>('identity-custom');
  if (custom) {
    custom.hidden = !url;
    if (url) custom.src = url;
  }
}

/** Ejecuta un cambio y deja el error junto a los controles. */
async function change(action: () => Promise<AppIdentity>): Promise<void> {
  const message = byId('identity-message');
  if (message) message.textContent = '';
  try {
    show(await action());
  } catch (error) {
    if (message) message.textContent = typeof error === 'string' ? error : 'No se pudo aplicar el cambio.';
  }
}

function wire(): void {
  byId('identity-form')?.addEventListener('submit', (event) => {
    event.preventDefault();
    const name = byId<HTMLInputElement>('identity-name')?.value ?? '';
    const invalid = nameError(name);
    void change(() => (invalid ? Promise.reject(invalid) : identitySetName(name)));
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-identity-icon]')) {
    button.addEventListener('click', () => void change(() => identitySetIcon(button.dataset.identityIcon ?? '')));
  }
  byId('identity-pick')?.addEventListener('click', () => void change(identityPickIcon));
  byId('identity-reset')?.addEventListener('click', () => {
    byId<HTMLInputElement>('identity-name')?.blur();
    void change(identityReset);
  });
}

wire();
// Fuera de Tauri (demo en el navegador) se queda el nombre por defecto.
void identityGet().then(show, () => undefined);
void onIdentityChanged(show).catch(() => undefined);
