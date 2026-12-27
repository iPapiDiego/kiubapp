import { invoke } from '@tauri-apps/api/core';

/**
 * Abre el diálogo de impresión del sistema sobre la webview local «shell».
 * La promesa se resuelve cuando el trabajo se encola; el diálogo puede seguir
 * abierto o imprimiendo después. La zona de impresión la gestiona la interfaz.
 */
export const exportPdfPrint = (): Promise<void> => invoke('export_print');
