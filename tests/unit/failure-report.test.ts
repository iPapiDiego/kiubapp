import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import * as tauriApi from '../../src/lib/tauri';
import { FAILURE_CODES, normalizeFailureCode } from '../../src/types/failure-report';
import { failureReportTheme } from '../../src/scripts/failure-report';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const component = read('src/components/whatsapp/settings/SettingsFailureReport.astro');
const script = read('src/scripts/failure-report.ts');
const rustService = read('src-tauri/src/services/failure_report.rs');
const rustCommand = read('src-tauri/src/commands/failure_report.rs');

describe('informe de fallos (C7)', () => {
  test('Ajustes ofrece Crear informe, diálogo con texto completo, Guardar y Copiar, sin red', () => {
    expect(read('src/components/whatsapp/settings/SettingsAbout.astro')).toContain('SettingsFailureReport');
    expect(component).toContain('Crear informe de fallos');
    expect(component).toContain('<dialog');
    expect(component).toContain('id="failure-report-dialog"');
    expect(component).toContain('glass-menu');
    expect(component).toContain('<pre');
    expect(component).toContain('id="failure-report-text"');
    expect(component).toContain('>Guardar</button');
    expect(component).toContain('>Copiar</button');
    expect(component).toContain('aria-labelledby="failure-report-title"');
    expect(component).toContain('focus-visible:outline-primary');
    expect(script).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon/);
    expect(script).toContain('dialog.showModal()');
    expect(script).toContain('navigator.clipboard');
    expect(script).toContain('saveFailureReport(currentId)');
    expect(script).toContain('forgetFailureReport(currentId)');
    expect(script).toContain('closeDialog');
  });

  test('wrapper y tipos compartidos están registrados', () => {
    expect(typeof tauriApi.failureReport).toBe('function');
    expect(typeof tauriApi.saveFailureReport).toBe('function');
    expect(typeof tauriApi.forgetFailureReport).toBe('function');
    expect(typeof tauriApi.recordFailure).toBe('function');
    expect(read('src/types/failure-report.ts')).toContain('id: string;');
    expect(read('src/lib/tauri/failure-report.ts')).toContain('saveFailureReport(id: string)');
    expect(read('src/lib/tauri/failure-report.ts')).toContain("invoke<boolean>('save_failure_report', { id })");
    expect(read('src/scripts/failure-report.ts')).toContain('saveFailureReport(currentId)');
    expect(read('src/scripts/failure-report.ts')).not.toContain('saveFailureReport(failureReportTheme');
    expect(FAILURE_CODES).toContain('other');
    expect(FAILURE_CODES).toContain('updater_offline');
    expect(normalizeFailureCode('no_space')).toBe('no_space');
    expect(normalizeFailureCode('nombre inventado')).toBe('other');
    expect(normalizeFailureCode(null)).toBe('other');
    expect(normalizeFailureCode(123)).toBe('other');
  });

  test('solo se genera en Rust con lista cerrada y acceso desbloqueado', () => {
    expect(rustService).toContain('pub enum FailureCode');
    expect(rustService).toContain('pub const MAX_FAILURES: usize = 50;');
    expect(rustService).toContain('FailureCode::from_interface');
    expect(rustService).toContain('_ => FailureCode::Other');
    expect(rustService).toContain('write_private_report');
    expect(rustService).toContain('0o600');
    expect(rustCommand).toContain('fn ensure_access');
    expect(rustCommand).toContain('MAIN_WINDOW_LABEL');
    expect(rustCommand).toContain('status.locked');
    expect(rustCommand).toContain("failure_report");
    expect(rustCommand).toContain('save_failure_report');
    expect(rustCommand).toContain('forget_failure_report');
    expect(rustCommand).toContain('record_failure');
    expect(rustCommand).toContain('last_report()');
    expect(rustCommand).toContain('save_to(&id, &path)');
    expect(rustService).toContain('pub id: String');
    expect(read('src-tauri/src/services/failure_report_store.rs')).toContain('pub fn save_to');
    expect(rustCommand).not.toMatch(/reqwest|http:\/\/|https:\/\//);
    expect(read('src/lib/logger.ts')).toContain('recordFailure');
  });

  test('el tema del informe sale del atributo validado, con other por defecto', () => {
    const prior = globalThis.document;
    try {
      (globalThis as Record<string, unknown>).document = {
        documentElement: { dataset: { theme: 'cristal-oscuro' } },
      };
      expect(failureReportTheme()).toBe('cristal-oscuro');
      (globalThis as Record<string, unknown>).document = {
        documentElement: { dataset: {} },
      };
      expect(failureReportTheme()).toBe('other');
    } finally {
      if (prior === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = prior;
    }
  });
});
