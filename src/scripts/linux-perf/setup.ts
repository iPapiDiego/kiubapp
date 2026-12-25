/** Conecta la tarjeta «Prueba de rendimiento» de Acerca de. */
import { quitApp, setGraphicsTest } from '../../lib/tauri/graphics';
import type { GraphicsStatus, GraphicsTest } from '../../types/graphics';
import { runPerfTest } from './run';

export function setupPerfTest(status: GraphicsStatus): void {
  const start = document.getElementById('linux-perf-start') as HTMLButtonElement | null;
  const output = document.getElementById('linux-perf-result');
  const note = document.getElementById('linux-perf-note');
  const copy = document.getElementById('linux-perf-copy');
  if (!start || !output) return;
  const say = (text: string): void => {
    if (note) note.textContent = text;
  };
  start.addEventListener('click', () => {
    const abort = new AbortController();
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.id = 'linux-perf-cancel';
    cancel.className = 'glass-button fixed bottom-4 right-4 z-[2147482500] min-h-11 rounded-full bg-surface-container px-6 text-on-surface';
    cancel.textContent = 'Cancelar prueba (Esc)';
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') abort.abort();
    };
    cancel.addEventListener('click', () => abort.abort());
    window.addEventListener('keydown', onKey, true);
    document.body.append(cancel);
    cancel.focus();
    start.disabled = true;
    void runPerfTest(status, abort.signal, say)
      .then((text) => {
        output.textContent = text;
        output.hidden = false;
        if (copy) copy.hidden = false;
        say('Terminada. Pulsa «Copiar» y pega el texto donde quieras enviarlo.');
      })
      .catch(() => say('No se pudo completar la prueba.'))
      .finally(() => {
        window.removeEventListener('keydown', onKey, true);
        cancel.remove();
        start.disabled = false;
        start.focus();
      });
  });
  copy?.addEventListener('click', () => {
    void navigator.clipboard
      .writeText(output.textContent ?? '')
      .then(() => say('Copiado'))
      .catch(() => say('No se pudo copiar; selecciona el texto.'));
  });
  for (const button of document.querySelectorAll<HTMLButtonElement>('[data-graphics-test]')) {
    const test = button.dataset.graphicsTest as GraphicsTest;
    button.addEventListener('click', () => {
      // Se guarda para un solo arranque y la app se cierra: reabrirla es manual y seguro.
      void setGraphicsTest(test)
        .then(() => {
          say('Guardado para el próximo arranque. La app se cierra: vuelve a abrirla y repite la prueba.');
          window.setTimeout(() => void quitApp().catch(() => {}), 2500);
        })
        .catch(() => say('No se pudo preparar la variante.'));
    });
  }
}
