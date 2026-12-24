import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { AppIdentity } from '../../types/identity';

export const identityGet = (): Promise<AppIdentity> => invoke('identity_get');
export const identitySetName = (name: string): Promise<AppIdentity> => invoke('identity_set_name', { name });
export const identitySetIcon = (icon: string): Promise<AppIdentity> => invoke('identity_set_icon', { icon });
/** Abre el diálogo nativo; sin elección devuelve el estado actual. */
export const identityPickIcon = (): Promise<AppIdentity> => invoke('identity_pick_icon');
export const identityReset = (): Promise<AppIdentity> => invoke('identity_reset');
export const onIdentityChanged = (handler: (identity: AppIdentity) => void): Promise<UnlistenFn> =>
  listen<AppIdentity>('identity://changed', (event) => handler(event.payload));
