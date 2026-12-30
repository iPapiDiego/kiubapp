/** Diálogo de «Crear informe de fallos» (Ajustes > Acerca de). */
import { isTauriRuntime } from '../lib/platform';
import {
  failureReport,
  forgetFailureReport,
  saveFailureReport,
} from '../lib/tauri/failure-report';

/** Tema actual para el informe; Rust valida el valor contra su lista cerrada. */
export function failureReportTheme(): string {
  const theme = document.documentElement.dataset.theme;
  return typeof theme === 'string' && theme.length > 0 ? theme : 'other';
}

function setupFailureReport(): void {
  const open = document.getElementById('failure-report-open') as HTMLButtonElement | null;
  const dialog = document.getElementById('failure-report-dialog') as HTMLDialogElement | null;
  const text = document.getElementById('failure-report-text');
  const status = document.getElementById('failure-report-status');
  const copy = document.getElementById('failure-report-copy') as HTMLButtonElement | null;
  const save = document.getElementById('failure-report-save') as HTMLButtonElement | null;
  const close = document.getElementById('failure-report-close') as HTMLButtonElement | null;
  const note = document.getElementById('failure-report-note');
  if (!open || !dialog || !text || !status || !copy || !save || !close) return;

  let current = '';
  let currentId = '';
  let busy = false;
  const setStatus = (value: string): void => {
    status.textContent = value;
  };
  const setActions = (enabled: boolean): void => {
    copy.disabled = !enabled;
    save.disabled = !enabled;
  };
  const closeDialog = (): void => {
    if (dialog.open) dialog.close();
  };

  if (!isTauriRuntime()) {
    open.disabled = true;
    if (note) note.hidden = false;
    return;
  }

  open.addEventListener('click', () => {
    if (busy) return;
    busy = true;
    current = '';
    currentId = '';
    text.textContent = 'Preparando informe…';
    setActions(false);
    setStatus('');
    open.disabled = true;
    if (!dialog.open) dialog.showModal();
    close.focus();
    void failureReport(failureReportTheme())
      .then((report) => {
        current = typeof report?.text === 'string' ? report.text : '';
        currentId = typeof report?.id === 'string' ? report.id : '';
        if (!current || !currentId) throw new Error('informe vacío');
        text.textContent = current;
        text.scrollTop = 0;
        setActions(true);
      })
      .catch(() => {
        text.textContent = 'No se pudo crear el informe de fallos.';
        setStatus('Inténtalo de nuevo.');
        setActions(false);
      })
      .finally(() => {
        busy = false;
        open.disabled = false;
      });
  });

  copy.addEventListener('click', () => {
    if (!current) return;
    void navigator.clipboard
      .writeText(current)
      .then(() => setStatus('Copiado.'))
      .catch(() => setStatus('No se pudo copiar; selecciona el texto.'));
  });

  save.addEventListener('click', () => {
    if (!current || !currentId || busy) return;
    busy = true;
    save.disabled = true;
    copy.disabled = true;
    setStatus('Guardando…');
    void saveFailureReport(currentId)
      .then((saved) => setStatus(saved ? 'Informe guardado.' : 'Guardado cancelado.'))
      .catch(() => setStatus('No se pudo guardar el informe.'))
      .finally(() => {
        busy = false;
        save.disabled = !current;
        copy.disabled = !current;
      });
  });

  close.addEventListener('click', closeDialog);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeDialog();
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) closeDialog();
  });
  dialog.addEventListener('close', () => {
    if (currentId) {
      void forgetFailureReport(currentId).catch(() => {
        // Al bloquear la app Rust ya olvida el informe.
      });
      currentId = '';
    }
    current = '';
    setActions(false);
    open.focus();
  });
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupFailureReport, { once: true });
  } else {
    setupFailureReport();
  }
}
