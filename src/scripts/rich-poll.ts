import type { MessagePoll, PollOption } from '../types/rich';
import { togglePollSelection } from './poll-rules';

/** Índices que la persona tiene marcados ahora mismo. */
export function selectedPollIndexes(poll: MessagePoll): number[] {
  return poll.options.flatMap((option, index) => (option.mine ? [index] : []));
}

/**
 * Voto optimista: marca las opciones elegidas y ajusta los recuentos como si
 * el voto propio se hubiera aplicado ya. Nunca inventa opciones nuevas.
 */
export function applyPollVote(poll: MessagePoll, selection: readonly number[]): MessagePoll {
  const before = selectedPollIndexes(poll);
  const hadMine = before.length > 0;
  const hasMine = selection.length > 0;
  const options: PollOption[] = poll.options.map((option, index) => {
    const wasMine = option.mine;
    const mine = selection.includes(index);
    const votes = Math.max(0, option.votes + (mine ? 1 : 0) - (wasMine ? 1 : 0));
    return { ...option, mine, votes };
  });
  const voters = Math.max(0, poll.voters + (hasMine && !hadMine ? 1 : 0) - (!hasMine && hadMine ? 1 : 0));
  return { ...poll, options, voters };
}

/** Siguiente selección al pulsar una opción, según si admite varias respuestas. */
export function nextPollSelection(poll: MessagePoll, index: number): number[] {
  return togglePollSelection(selectedPollIndexes(poll), index, poll.multiple);
}

/** Ancho de la barra de resultados (0–100), proporcional a los votos totales. */
export function pollBarPercent(votes: number, voters: number): number {
  if (!Number.isFinite(votes) || !Number.isFinite(voters) || votes <= 0 || voters <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((votes / voters) * 100)));
}

export function pollVotesLabel(count: number): string {
  const value = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  return value === 1 ? '1 voto' : `${value} votos`;
}
