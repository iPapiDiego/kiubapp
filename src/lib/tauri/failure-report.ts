import { invoke } from '@tauri-apps/api/core';
import type { FailureReport } from '../../types';

/** Genera el informe local en Rust sin guardarlo ni enviarlo. */
export async function failureReport(theme?: string): Promise<FailureReport> {
  return invoke<FailureReport>('failure_report', { theme: theme ?? null });
}

/** Guarda exactamente el texto enseñado para `id`; nunca envía el texto. */
export async function saveFailureReport(id: string): Promise<boolean> {
  return invoke<boolean>('save_failure_report', { id });
}

/** Olvida el informe al cerrar el diálogo de Ajustes. */
export async function forgetFailureReport(id: string): Promise<void> {
  return invoke<void>('forget_failure_report', { id });
}

/** Registra un fallo ya clasificado (solo ventana principal desbloqueada). */
export async function recordFailure(code: string): Promise<void> {
  return invoke<void>('record_failure', { code });
}
