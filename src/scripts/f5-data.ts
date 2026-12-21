import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { isTauriRuntime } from '../lib/platform';
import {
  waProfileGet,
  waProfileQr,
  waProfileQrRevoke,
  waProfileSetAbout,
  waProfileSetName,
} from '../lib/tauri/wa';
import type { WaProfile } from '../types/wa';
import { demoQrDataUrl, type ProfileField } from './profile-logic';

const EMPTY_PROFILE: WaProfile = { name: '', about: '', phone_formatted: '', avatar: null };

let demoProfile: WaProfile | null = null;
let demoQrSeed = 7;

function parseProfile(raw: unknown): WaProfile {
  if (typeof raw !== 'string') return { ...EMPTY_PROFILE };
  try {
    const parsed = JSON.parse(raw) as Partial<WaProfile>;
    return {
      name: typeof parsed.name === 'string' ? parsed.name : '',
      about: typeof parsed.about === 'string' ? parsed.about : '',
      phone_formatted: typeof parsed.phone_formatted === 'string' ? parsed.phone_formatted : '',
      avatar: typeof parsed.avatar === 'string' ? parsed.avatar : null,
    };
  } catch {
    return { ...EMPTY_PROFILE };
  }
}

async function demoProfileFixture(): Promise<WaProfile> {
  if (demoProfile) return { ...demoProfile };
  const mod = await import('../../tests/fixtures/f5-profile.json?raw');
  demoProfile = parseProfile((mod as { default?: unknown }).default ?? mod);
  return { ...demoProfile };
}

/** Perfil propio; en demo usa un fixture local y en nativo el wrapper real. */
export async function loadProfile(force = false): Promise<WaProfile> {
  if (!isTauriRuntime()) {
    if (force) demoProfile = null;
    return demoProfileFixture();
  }
  return waProfileGet();
}

/** Guarda un campo del perfil; false si el usuario cancela la confirmación nativa. */
export async function saveProfileField(field: ProfileField, value: string): Promise<boolean> {
  if (!isTauriRuntime()) {
    const current = await demoProfileFixture();
    demoProfile = field === 'name' ? { ...current, name: value } : { ...current, about: value };
    return true;
  }
  const result = field === 'name' ? await waProfileSetName(value) : await waProfileSetAbout(value);
  return result !== null;
}

export async function loadProfileQr(revoke = false): Promise<string> {
  if (!isTauriRuntime()) {
    if (revoke) demoQrSeed += 1;
    return demoQrDataUrl(demoQrSeed);
  }
  const result = revoke ? await waProfileQrRevoke() : await waProfileQr();
  if (!result) throw new Error('cancelled');
  return result.png;
}

/** Escucha actualizaciones de perfil; devuelve la función para desuscribirse. */
export function onProfileUpdate(callback: () => void): () => void {
  if (!isTauriRuntime()) return () => {};
  let active = true;
  let unlisten: UnlistenFn | undefined;
  void listen('wa://profile-update', () => callback())
    .then((fn) => {
      if (active) unlisten = fn;
      else fn();
    })
    .catch(() => {});
  return () => {
    active = false;
    unlisten?.();
  };
}

/** Ejecuta la carga cuando el shell está desbloqueado y conectado. */
export function whenShellReady(load: () => void): () => void {
  if (!isTauriRuntime()) {
    load();
    return () => {};
  }
  const ready = (): boolean =>
    document.documentElement.dataset.locked === 'false' &&
    document.documentElement.dataset.waState === 'connected';
  if (ready()) {
    load();
    return () => {};
  }
  const onReady = (): void => {
    if (ready()) load();
  };
  window.addEventListener('shell-lock-changed', onReady);
  window.addEventListener('wa-state-change', onReady);
  return () => {
    window.removeEventListener('shell-lock-changed', onReady);
    window.removeEventListener('wa-state-change', onReady);
  };
}
