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
import {
  CUSTOM_ICON,
  createIdentityModel,
  customIconUrl,
  type IdentityApi,
  type IdentityModel,
  type IdentitySnapshot,
  type IdentityTimers,
} from './identity-logic';

const byId = <T extends HTMLElement>(id: string, doc: Document) => doc.getElementById(id) as T | null;

const tauriApi: IdentityApi = {
  get: identityGet,
  setName: identitySetName,
  setIcon: identitySetIcon,
  pickIcon: identityPickIcon,
  reset: identityReset,
  onChanged: onIdentityChanged,
};

/** Conecta la tarjeta al estado; se exporta para probarla con un DOM y una API falsos. */
export function setupIdentity(doc: Document, api: IdentityApi, timers?: IdentityTimers): IdentityModel {
  const model = createIdentityModel(api, timers);
  const form = byId<HTMLFormElement>('identity-form', doc);
  const input = byId<HTMLInputElement>('identity-name', doc);
  const iconGroup = byId<HTMLElement>('identity-icons', doc);
  const error = byId<HTMLElement>('identity-message', doc);
  const status = byId<HTMLElement>('identity-status', doc);
  const customImg = byId<HTMLImageElement>('identity-custom', doc);
  const actionButtons = ['identity-pick', 'identity-reset', 'identity-save']
    .map((id) => byId<HTMLButtonElement>(id, doc))
    .filter((button): button is HTMLButtonElement => button !== null);
  const iconButtons = [...doc.querySelectorAll<HTMLButtonElement>('[data-identity-icon]')];
  let restoreFocus: HTMLElement | null = null;
  let wasBusy = false;
  const rememberFocus = (target: HTMLElement | null): void => {
    if (!model.snapshot().busy) restoreFocus = target;
  };
  const returnFocus = (target: HTMLElement | null): void => {
    if (!target || target.isConnected === false) return;
    if ((target as HTMLButtonElement).disabled || target.hidden) return;
    if (typeof target.focus !== 'function' || doc.activeElement === target) return;
    if (doc.activeElement && doc.activeElement !== doc.body) return;
    target.focus();
  };

  const render = (state: IdentitySnapshot): void => {
    const { identity } = state;
    const customUrl = identity ? customIconUrl(identity.customIcon) : null;
    if (identity) {
      doc.title = identity.name;
      for (const node of doc.querySelectorAll('[data-app-name], [data-app-name-row] h3')) {
        node.textContent = identity.name;
      }
      if (input && doc.activeElement !== input) input.value = identity.name;
      for (const button of iconButtons) {
        const id = button.dataset.identityIcon ?? '';
        const isCustom = id === CUSTOM_ICON;
        const available = !isCustom || customUrl !== null;
        if (isCustom) button.hidden = !available;
        button.disabled = state.busy || !available;
        button.setAttribute('aria-pressed', String(available && identity.icon === id));
      }
      if (customImg) {
        if (customUrl) customImg.src = customUrl;
        else customImg.removeAttribute('src');
      }
    } else {
      for (const button of iconButtons) {
        button.disabled = state.busy || button.dataset.identityIcon === CUSTOM_ICON;
      }
    }
    for (const button of actionButtons) button.disabled = state.busy;
    const busy = String(state.busy);
    form?.setAttribute('aria-busy', busy);
    iconGroup?.setAttribute('aria-busy', busy);
    if (error) {
      error.textContent = state.error;
      error.hidden = !state.error;
    }
    if (status) {
      status.textContent = state.status;
      status.hidden = !state.status;
    }
    if (wasBusy && !state.busy) {
      const target = restoreFocus;
      restoreFocus = null;
      returnFocus(target);
    }
    wasBusy = state.busy;
  };

  form?.addEventListener('submit', (event) => {
    event.preventDefault();
    const active = doc.activeElement as HTMLElement | null;
    rememberFocus(active && typeof active.focus === 'function' ? active : byId('identity-save', doc));
    void model.saveName(input?.value ?? '');
  });
  for (const button of iconButtons) {
    button.addEventListener('click', () => {
      rememberFocus(button);
      void model.chooseIcon(button.dataset.identityIcon ?? '');
    });
  }
  const pickButton = byId<HTMLButtonElement>('identity-pick', doc);
  pickButton?.addEventListener('click', () => {
    rememberFocus(pickButton);
    void model.pickIcon();
  });
  const resetButton = byId<HTMLButtonElement>('identity-reset', doc);
  resetButton?.addEventListener('click', () => {
    rememberFocus(resetButton);
    input?.blur();
    void model.reset();
  });

  model.subscribe(render);
  render(model.snapshot());
  // Fuera de Tauri (demo en el navegador) la consulta falla y se queda el estado por defecto.
  void api.get().then((identity: AppIdentity) => model.hydrate(identity), () => undefined);
  void api.onChanged((identity: AppIdentity) => model.receive(identity)).catch(() => undefined);
  return model;
}

if (typeof document !== 'undefined') setupIdentity(document, tauriApi);
