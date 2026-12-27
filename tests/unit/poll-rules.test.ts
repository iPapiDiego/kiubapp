// RUTA FINAL: tests/unit/poll-rules.test.ts
// Al colocar: copiar sin el sufijo .txt. Contrato en .pipeline/logs/v160-t3g-pruebas.md
import { describe, expect, test } from 'bun:test';
import { validatePoll, togglePollSelection } from '../../src/scripts/poll-rules';

describe('encuestas', () => {
  test('recorta, quita filas vacías del final y acepta de 2 a 12', () => {
    expect(validatePoll(' ¿Qué? ', [' A ', 'B', ''], false)).toEqual({ ok: true, question: '¿Qué?', options: ['A', 'B'], multiple: false });
    expect(validatePoll('q', Array.from({ length: 12 }, (_, i) => String(i)), true).ok).toBe(true);
  });
  test('explica cada rechazo', () => {
    const reason = (question: string, options: string[]) => validatePoll(question, options, false);
    expect(reason(' ', ['a', 'b'])).toEqual({ ok: false, reason: 'question' });
    expect(reason('q', ['a', ''])).toEqual({ ok: false, reason: 'few' });
    expect(reason('q', ['a', '', 'b'])).toEqual({ ok: false, reason: 'empty' });
    expect(reason('q', Array.from({ length: 13 }, (_, i) => String(i)))).toEqual({ ok: false, reason: 'many' });
    for (const pair of [['Sí', 'sí'], ['a', ' a '], ['é', 'e\u0301']]) expect(reason('q', pair)).toEqual({ ok: false, reason: 'repeated' });
    expect(reason('q', ['a', 'á'.repeat(101)])).toEqual({ ok: false, reason: 'long' });
  });
  test('votar y cambiar el voto', () => {
    expect(togglePollSelection([0], 1, false)).toEqual([1]);
    expect(togglePollSelection([1], 1, false)).toEqual([]);
    expect(togglePollSelection([0], 1, true)).toEqual([0, 1]);
    expect(togglePollSelection([0, 1], 0, true)).toEqual([1]);
  });
});
