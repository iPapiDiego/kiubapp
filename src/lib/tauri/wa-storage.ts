import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type { WaStorageState } from '../../types/wa-storage';

/** Consulta el estado de las bases locales. */
export const waStorageStatus = (): Promise<WaStorageState> => invoke('wa_storage_status');
/** Vuelve a intentar después de resolver un error de almacenamiento. */
export const waStorageRetry = (): Promise<void> => invoke('wa_storage_retry');
/** Aparta los chats actuales y empieza de cero tras confirmar. */
export const waStorageStartOver = (): Promise<void> => invoke('wa_storage_start_over');

/** Escucha cambios de estado del almacenamiento local. */
export const onWaStorage = (handler: (state: WaStorageState) => void): Promise<UnlistenFn> => listen<WaStorageState>('wa://storage', event => handler(event.payload));
