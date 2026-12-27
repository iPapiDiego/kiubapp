import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  DEFAULT_DELAYS,
  DELAYS,
  ROOT,
  deferred,
  docEl,
  fakeMedia,
  fakeWindow,
  h,
  installExportGlobals,
  msg,
  photoMsg,
  resetBetween,
  restoreExportGlobals,
  select,
  sleep,
  store,
  waitFor,
} from '../fixtures/export-print-harness';

beforeAll(installExportGlobals);
afterAll(restoreExportGlobals);
beforeEach(resetBetween);

describe('exportar a PDF: estado reactivo y ciclo de vida', () => {
  test('márgenes: 60 s tras la señal de fin, tope 30 min y 1 s de guarda para reexportar', () => {
    expect(DEFAULT_DELAYS.grace).toBe(60_000);
    expect(DEFAULT_DELAYS.maxOpen).toBe(30 * 60_000);
    expect(DEFAULT_DELAYS.restartGuard).toBe(1_000);
  });

  test('afterprint no borra al momento: programa el borrado a 60 s y un nuevo blur lo cancela', async () => {
    const pending = deferred<void>();
    h().printImpl = () => pending.promise;
    select([msg('a', 100, { text: 'Hola' })]);
    const run = store.startExportPdf();
    await waitFor(() => store.exportState.phase === 'printing', 'impresión');
    fakeWindow.dispatchEvent(new Event('afterprint'));
    expect(store.exportState.document).not.toBeNull();
    expect(store.exportState.phase).toBe('printing');
    // Un blur nuevo cancela el borrado programado.
    fakeWindow.dispatchEvent(new Event('blur'));
    await sleep(DELAYS.grace + 20);
    expect(store.exportState.phase).toBe('printing');
    expect(store.exportState.document).not.toBeNull();
    // beforeprint también lo cancela.
    fakeWindow.dispatchEvent(new Event('afterprint'));
    fakeWindow.dispatchEvent(new Event('beforeprint'));
    await sleep(DELAYS.grace + 20);
    expect(store.exportState.document).not.toBeNull();
    // Otro afterprint lo vuelve a programar y ahora sí borra tras la espera.
    fakeWindow.dispatchEvent(new Event('afterprint'));
    expect(store.exportState.document).not.toBeNull();
    await sleep(DELAYS.grace + 20);
    expect(store.exportState.phase).toBe('idle');
    expect(store.exportState.document).toBeNull();
    expect(store.exportState.notice).toBeNull();
    pending.resolve();
    await run;
  });

  test('foco y salida de matchMedia programan el borrado; entrar en print o blur lo cancelan', async () => {
    const pending = deferred<void>();
    h().printImpl = () => pending.promise;
    select([msg('a', 100, { text: 'Hola' })]);
    const run = store.startExportPdf();
    await waitFor(() => store.exportState.phase === 'printing', 'impresión');
    // Foco sin blur previo ya programa (no borra al momento).
    fakeWindow.dispatchEvent(new Event('focus'));
    expect(store.exportState.document).not.toBeNull();
    await sleep(DELAYS.grace + 20);
    expect(store.exportState.document).toBeNull();
    pending.resolve();
    await run;

    resetBetween();
    const pending2 = deferred<void>();
    h().printImpl = () => pending2.promise;
    select([msg('a', 100, { text: 'Hola' })]);
    const run2 = store.startExportPdf();
    await waitFor(() => store.exportState.phase === 'printing', 'impresión 2');
    fakeMedia.emit(true);
    fakeMedia.emit(false);
    expect(store.exportState.document).not.toBeNull();
    await sleep(8);
    // Volver a entrar en print cancela el borrado programado.
    fakeMedia.emit(true);
    await sleep(DELAYS.grace + 20);
    expect(store.exportState.document).not.toBeNull();
    fakeMedia.emit(false);
    await sleep(DELAYS.grace + 20);
    expect(store.exportState.phase).toBe('idle');
    expect(store.exportState.document).toBeNull();
    pending2.resolve();
    await run2;
  });
  test('X6: con modo presentación o bloqueada no exporta y lo explica', async () => {
    select([msg('a', 100, { text: 'Hola' })]);
    docEl.dataset.presentation = 'on';
    await store.startExportPdf();
    expect(h().printCalls).toBe(0);
    expect(store.exportState.document).toBeNull();
    expect(store.exportState.notice).toEqual({
      text: 'No se puede exportar con el modo presentación activo. Apágalo para exportar.',
      error: true,
    });
    store.dismissExportNotice();
    expect(store.exportState.notice).toBeNull();

    resetBetween();
    select([msg('a', 100, { text: 'Hola' })]);
    docEl.dataset.locked = 'true';
    await store.startExportPdf();
    expect(h().printCalls).toBe(0);
    expect(store.exportState.notice?.text).toContain('bloqueada');

    resetBetween();
    select([msg('a', 100, { text: 'Hola' })]);
    docEl.dataset.presentation = 'on';
    docEl.dataset.locked = 'true';
    await store.startExportPdf();
    expect(store.exportState.notice?.text).toContain('bloqueada');
  });

  test('si el modo presentación se activa mientras prepara, cancela sin imprimir', async () => {
    const local = deferred<{ url: string; kind: 'original' } | null>();
    h().localImpl = () => local.promise;
    select([photoMsg('foto', 100)]);
    const run = store.startExportPdf();
    await waitFor(() => h().localCalls.length === 1, 'consulta local');
    docEl.dataset.presentation = 'on';
    local.resolve({ url: 'asset://localhost/wa-media/foto.jpg', kind: 'original' });
    await run;
    expect(h().printCalls).toBe(0);
    expect(store.exportState.phase).toBe('idle');
    expect(store.exportState.document).toBeNull();
    expect(store.exportState.notice?.text).toContain('modo presentación');
  });

  test('vacío avisa; solo se ignora el doble clic en preparing y en el primer segundo', async () => {
    h().items = new Map();
    await store.startExportPdf();
    expect(h().printCalls).toBe(0);
    expect(store.exportState.notice?.text).toContain('No hay mensajes');

    // Durante preparing se ignora cualquier segundo inicio.
    resetBetween();
    const local = deferred<{ url: string; kind: 'original' } | null>();
    h().localImpl = () => local.promise;
    select([photoMsg('foto', 100), msg('a', 100, { text: 'Hola' })]);
    const first = store.startExportPdf();
    await waitFor(() => h().localCalls.length === 1, 'preparando');
    await store.startExportPdf();
    expect(h().localCalls).toEqual(['foto']);
    local.resolve({ url: 'asset://localhost/wa-media/foto.jpg', kind: 'original' });
    await first;
    expect(h().printCalls).toBe(1);

    // En el primer segundo tras imprimir se ignora el doble clic.
    await store.startExportPdf();
    expect(h().printCalls).toBe(1);
    // Pasado el primer segundo, una nueva exportación reemplaza a la anterior.
    await sleep(DELAYS.restartGuard + 10);
    h().items = new Map([['b', msg('b', 200, { text: 'Nueva' })]]);
    await store.startExportPdf();
    expect(h().printCalls).toBe(2);
    expect(store.exportState.document?.days[0]?.entries.map((entry) => entry.id)).toEqual(['b']);
    expect(store.exportState.phase).toBe('printing');
  });

  test('una nueva exportación reemplaza a la anterior durante el minuto de gracia', async () => {
    DELAYS.grace = 500;
    DELAYS.restartGuard = 5;
    const pending1 = deferred<void>();
    h().printImpl = () => pending1.promise;
    select([msg('a', 100, { text: 'Vieja' })]);
    const run1 = store.startExportPdf();
    await waitFor(() => store.exportState.phase === 'printing', 'impresión 1');
    fakeWindow.dispatchEvent(new Event('afterprint'));
    await sleep(DELAYS.restartGuard + 5);
    h().items = new Map([['b', msg('b', 200, { text: 'Nueva' })]]);
    const pending2 = deferred<void>();
    h().printImpl = () => pending2.promise;
    const run2 = store.startExportPdf();
    await waitFor(() => h().printCalls === 2, 'impresión 2');
    expect(store.exportState.document?.days[0]?.entries.map((entry) => entry.id)).toEqual(['b']);
    // El plazo viejo de gracia ya no borra la nueva.
    await sleep(30);
    expect(store.exportState.document).not.toBeNull();
    pending1.resolve();
    pending2.resolve();
    await run1;
    await run2;
  });

  test('un fallo del comando limpia al instante, avisa y deja la app utilizable', async () => {
    h().printImpl = () => Promise.reject(new Error('dialogo no disponible'));
    select([msg('a', 100, { text: 'Hola' })]);
    await store.startExportPdf();
    expect(store.exportState.phase).toBe('idle');
    expect(store.exportState.document).toBeNull();
    expect(store.exportState.notice).toEqual({
      text: 'No se pudo abrir el diálogo de impresión. Inténtalo de nuevo.',
      error: true,
    });
    await sleep(DELAYS.restartGuard + 5);
    await store.startExportPdf();
    expect(h().printCalls).toBe(2);
  });

  test('borra al instante al bloquear, cambiar de cuenta, activar presentación o cerrar la página', async () => {
    const pending = deferred<void>();
    h().printImpl = () => pending.promise;
    select([msg('a', 100, { text: 'Hola' })]);

    let run = store.startExportPdf();
    await waitFor(() => store.exportState.phase === 'printing', 'impresión 1');
    fakeWindow.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: { locked: true } }));
    expect(store.exportState.phase).toBe('idle');
    expect(store.exportState.document).toBeNull();
    pending.resolve();
    await run;

    resetBetween();
    const pending2 = deferred<void>();
    h().printImpl = () => pending2.promise;
    select([msg('a', 100, { text: 'Hola' })]);
    run = store.startExportPdf();
    await waitFor(() => store.exportState.phase === 'printing', 'impresión 2');
    for (const listener of [...h().accountListeners]) listener({ type: 'reset' });
    expect(store.exportState.phase).toBe('idle');
    expect(store.exportState.document).toBeNull();
    pending2.resolve();
    await run;

    resetBetween();
    const pending3 = deferred<void>();
    h().printImpl = () => pending3.promise;
    select([msg('a', 100, { text: 'Hola' })]);
    run = store.startExportPdf();
    await waitFor(() => store.exportState.phase === 'printing', 'impresión 3');
    fakeWindow.dispatchEvent(new CustomEvent('wa-presentation-change', { detail: { active: true } }));
    expect(store.exportState.phase).toBe('idle');
    expect(store.exportState.document).toBeNull();
    pending3.resolve();
    await run;

    resetBetween();
    const pending4 = deferred<void>();
    h().printImpl = () => pending4.promise;
    select([msg('a', 100, { text: 'Hola' })]);
    run = store.startExportPdf();
    await waitFor(() => store.exportState.phase === 'printing', 'impresión 4');
    fakeWindow.dispatchEvent(new Event('pagehide'));
    expect(store.exportState.phase).toBe('idle');
    expect(store.exportState.document).toBeNull();
    pending4.resolve();
    await run;
  });

  test('tope máximo de 30 min: borra aunque no llegue ninguna señal y no lo cancela el blur', async () => {
    DELAYS.maxOpen = 25;
    DELAYS.grace = 1000;
    const pending = deferred<void>();
    h().printImpl = () => pending.promise;
    select([msg('a', 100, { text: 'Hola' })]);
    const run = store.startExportPdf();
    await waitFor(() => store.exportState.phase === 'printing', 'impresión');
    expect(store.exportState.document).not.toBeNull();
    fakeWindow.dispatchEvent(new Event('blur'));
    await sleep(10);
    expect(store.exportState.document).not.toBeNull();
    await sleep(25);
    expect(store.exportState.phase).toBe('idle');
    expect(store.exportState.document).toBeNull();
    pending.resolve();
    await run;
  });

  test('en modo demostración sin Tauri usa window.print y tampoco descarga archivos', async () => {
    h().native = false;
    select([msg('a', 100, { text: 'Hola' })]);
    await store.startExportPdf();
    expect(h().printCalls).toBe(0);
    expect(h().localCalls).toEqual([]);
    expect(h().windowPrintCalls).toBe(1);
    expect(store.exportState.phase).toBe('printing');
    expect(store.exportState.document?.count).toBe(1);
  });

  test('los módulos export-* no piden descargar ni marcar como leído ni notifican', () => {
    const files = [
      'src/scripts/export-model.ts',
      'src/scripts/export-print.svelte.ts',
      'src/lib/tauri/export-pdf.ts',
      'src/lib/tauri/export-photo.ts',
      'src/scripts/export-photo.ts',
    ];
    for (const file of files) {
      const source = readFileSync(resolve(ROOT, file), 'utf8');
      expect(source).not.toMatch(/waMediaOpen|waMediaSaveAs|waMarkRead|waSendText|waForward|waDeleteMessage/);
      expect(source).not.toMatch(/console\.(log|debug|info|warn|error)/);
    }
    const rust = readFileSync(resolve(ROOT, 'src-tauri/src/commands/export.rs'), 'utf8');
    expect(rust).toContain('super::lock::authorize(window)?');
    expect(rust).toMatch(/window\s*\.print\(\)/);
    expect(rust).toContain('NotificationService');
    expect(rust).toContain('LockService');
    expect(rust).toContain('export_photo_cached');
    expect(rust).not.toMatch(/media_download|wa_media_open|request\(/);
    expect(readFileSync(resolve(ROOT, 'src-tauri/src/lib.rs'), 'utf8'))
      .toContain('commands::export::export_print');
    expect(readFileSync(resolve(ROOT, 'src-tauri/src/lib.rs'), 'utf8'))
      .toContain('commands::export::export_photo_cached');
    expect(readFileSync(resolve(ROOT, 'src/pages/index.astro'), 'utf8'))
      .toContain('<ExportPrintZone slot="overlay" client:only="svelte" />');
  });
});
