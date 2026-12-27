/** Reglas de una encuesta: pregunta, de 2 a 12 opciones distintas y selección del voto. */
export const MAX_POLL_OPTIONS = 12;
export const MAX_POLL_QUESTION = 255;
export const MAX_POLL_OPTION = 100;

export type PollFailure = 'question' | 'few' | 'many' | 'empty' | 'long' | 'repeated';

export interface PollDraft {
  question: string;
  options: string[];
  multiple: boolean;
}

export type PollValidation =
  | ({ ok: true } & PollDraft)
  | { ok: false; reason: PollFailure };

export const POLL_REASON_TEXT: Record<PollFailure, string> = {
  question: 'Escribe la pregunta.',
  few: 'Añade al menos 2 opciones.',
  many: 'Máximo 12 opciones.',
  empty: 'Hay una opción vacía.',
  long: 'Cada opción admite hasta 100 letras.',
  repeated: 'Hay opciones repetidas.',
};

/** Compara sin distinguir mayúsculas ni tildes (incluye tildes compuestas). */
function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** Valida y recorta el borrador; explica el primer motivo que impide enviarlo. */
export function validatePoll(
  question: string,
  options: readonly string[],
  multiple: boolean,
): PollValidation {
  const cleanQuestion = question.trim();
  const questionLength = Array.from(cleanQuestion).length;
  if (questionLength < 1 || questionLength > MAX_POLL_QUESTION) {
    return { ok: false, reason: 'question' };
  }
  const clean = options.map((option) => option.trim());
  while (clean.length > 0 && clean[clean.length - 1] === '') clean.pop();
  if (clean.some((option) => option === '')) return { ok: false, reason: 'empty' };
  if (clean.length < 2) return { ok: false, reason: 'few' };
  if (clean.length > MAX_POLL_OPTIONS) return { ok: false, reason: 'many' };
  if (clean.some((option) => Array.from(option).length > MAX_POLL_OPTION)) {
    return { ok: false, reason: 'long' };
  }
  const seen = new Set<string>();
  for (const option of clean) {
    const key = fold(option);
    if (seen.has(key)) return { ok: false, reason: 'repeated' };
    seen.add(key);
  }
  return { ok: true, question: cleanQuestion, options: clean, multiple };
}

/** Marca o quita una opción; con una sola respuesta se sustituye y volver a pulsar la quita. */
export function togglePollSelection(
  selected: readonly number[],
  index: number,
  multiple: boolean,
): number[] {
  if (!Number.isInteger(index) || index < 0 || index >= MAX_POLL_OPTIONS) return [...selected];
  if (!multiple) return selected.includes(index) ? [] : [index];
  const next = new Set(selected.filter((value) => Number.isInteger(value) && value >= 0 && value < MAX_POLL_OPTIONS));
  if (next.has(index)) next.delete(index);
  else next.add(index);
  return [...next].sort((a, b) => a - b);
}

/** Texto del motivo para la interfaz. */
export function pollReasonText(reason: PollFailure): string {
  return POLL_REASON_TEXT[reason] ?? POLL_REASON_TEXT.question;
}
