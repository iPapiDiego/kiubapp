/** Arreglos de «Deshacer envío»: bloqueo inmediato, menciones, edición e historial. */
import { describe, expect, test } from 'bun:test';
import { loadComposerModules } from '../fixtures/composer-harness';

const scenarios = [
  'bloqueo-wa-sin-respuesta',
  'bloqueo-cola-ocupada',
  'bloqueo-ya-entregado',
  'menciones-deshacer-con-texto-nuevo',
  'edicion-deshacer-sale-con-borrador-combinado',
  'historial-reten-borrador-antes-de-esperar',
  'historial-error-libera-borrador',
  'historial-cambio-de-cuenta-no-reecribe',
  'historial-cierre-guarda-borrador',
];

describe('arreglos de deshacer envío', () => {
  for (const name of scenarios) {
    test(name, () => {
      const result = Bun.spawnSync(['bun', 'run', 'tests/fixtures/undo-send-fixes-scenarios.ts', name], {
        cwd: process.cwd(), stdout: 'pipe', stderr: 'pipe', timeout: 15_000,
      });
      expect(result.stderr.toString()).toBe('');
      expect(result.stdout.toString()).toContain(`ok ${name}`);
    }, 20_000);
  }

  test('durante la edición, Cmd/Ctrl+Z no deshace envíos aunque el cuadro esté vacío', async () => {
    const { input } = await loadComposerModules();
    for (const editing of [true, false]) {
      const seen: KeyboardEvent[] = [];
      const composer = input.createComposerInput({
        getText: () => '', setText: () => {}, getArea: () => null, editing: () => editing,
        onchange: () => {},
        mention: { handleKey: () => false, open: false, sync: () => {} },
        typing: { update: () => {}, stop: () => {} }, closeEmoji: () => {}, autosize: () => {},
        submit: () => {}, undo: (event: KeyboardEvent) => { seen.push(event); return true; },
      });
      let prevented = false;
      const event = {
        key: 'z', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false,
        keyCode: 0, preventDefault: () => { prevented = true; },
      } as unknown as KeyboardEvent;
      composer.handleKey(event);
      expect([seen.length, prevented]).toEqual(editing ? [0, false] : [1, true]);
    }
  });
});
