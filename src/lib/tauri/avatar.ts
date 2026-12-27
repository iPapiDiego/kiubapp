import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { WaAvatarChanged } from '../../types/wa';

/** Invalida la foto en memoria cuando el sidecar detecta un cambio. */
export const onWaAvatarChanged = (handler: (event: WaAvatarChanged) => void): Promise<UnlistenFn> =>
  listen<WaAvatarChanged>('wa://avatar-changed', event => handler(event.payload));
