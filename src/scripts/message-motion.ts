import type { Message, Reaction } from '../types/wa';

/** Un mensaje solo «llega» si es reciente; lo demás es historial. */
const RECENT_SECONDS = 120;
/** Un lote mayor es una carga o una resincronización, no una llegada. */
const MAX_ARRIVALS = 4;
/** Pasado este plazo, montar la fila es reciclarla y ya no se anima. */
const MARK_TTL_MS = 500;
export const TYPING_EXIT_MS = 150;

export interface MotionInput {
  chat: string;
  messages: readonly Message[];
  atBottom: boolean;
  loading: boolean;
  historical: boolean;
  nowSeconds: number;
}

export interface MotionSnapshot {
  chat: string;
  jid: string | null;
  ids: ReadonlySet<string>;
  ownIds: readonly string[];
  settled: boolean;
}

/** Decide, sin efectos, qué mensajes de esta actualización deben animarse. */
export function decideArrivals(
  previous: MotionSnapshot | null,
  input: MotionInput,
): { animate: string[]; snapshot: MotionSnapshot } {
  const { messages } = input;
  const snapshot: MotionSnapshot = {
    chat: input.chat,
    jid: messages[0]?.chat_jid ?? null,
    ids: new Set(messages.map((message) => message.id)),
    ownIds: messages.filter((message) => message.from_me).map((message) => message.id),
    settled: !input.loading && !input.historical,
  };
  const none = { animate: [], snapshot };
  if (!previous?.settled || !snapshot.settled || !input.atBottom) return none;
  if (previous.chat !== snapshot.chat) return none;
  if (previous.jid && snapshot.jid && previous.jid !== snapshot.jid) return none;
  const added = messages.filter((message) => !previous.ids.has(message.id));
  if (added.length > MAX_ARRIVALS) return none;
  // Si desaparece un mensaje propio y entra otro, es la confirmación (cambio de id).
  const replaced = previous.ownIds.some((id) => !snapshot.ids.has(id));
  const animate = added
    .filter((message) => input.nowSeconds - message.timestamp <= RECENT_SECONDS)
    .filter((message) => !(message.from_me && replaced))
    .map((message) => message.id);
  return { animate, snapshot };
}

/** Guarda las marcas de entrada hasta que la fila se monta; cada una sirve una vez. */
export function createMessageMotion(clock: () => number = Date.now) {
  let snapshot: MotionSnapshot | null = null;
  const marks = new Map<string, number>();
  const mark = (id: string): void => { marks.set(id, clock() + MARK_TTL_MS); };
  return {
    mark,
    observe(input: MotionInput): void {
      const next = decideArrivals(snapshot, input);
      snapshot = next.snapshot;
      next.animate.forEach(mark);
    },
    /** `true` solo si todos los ids de la fila acaban de llegar. */
    take(ids: readonly string[]): boolean {
      const now = clock();
      const fresh = ids.length > 0 && ids.every((id) => (marks.get(id) ?? -1) >= now);
      ids.forEach((id) => marks.delete(id));
      return fresh;
    },
  };
}

/** Acción de fila: aplica la entrada y retira la clase al terminar. */
export function enterRow(node: HTMLElement, params: { take: () => boolean; className: string }) {
  if (!params.take()) return;
  node.classList.add(params.className);
  // Los hijos también emiten `animationend`: solo cuenta el de la entrada.
  const done = (event: AnimationEvent): void => {
    if (event.animationName.startsWith('msg-in')) node.classList.remove(params.className);
  };
  node.addEventListener('animationend', done);
  return { destroy: () => node.removeEventListener('animationend', done) };
}

export type TypingPhase = 'off' | 'on' | 'leaving';

/** Mantiene la fila «escribiendo…» un instante para que salga con suavidad. */
export function createTypingExit(apply: (phase: TypingPhase) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let phase: TypingPhase = 'off';
  const set = (next: TypingPhase): void => {
    clearTimeout(timer);
    phase = next;
    apply(next);
  };
  return {
    /** `instant` al cambiar de chat, al llegar el mensaje o con movimiento reducido. */
    update(typing: boolean, instant: boolean): boolean {
      const appeared = typing && phase === 'off' && !instant;
      if (typing) set('on');
      else if (instant || phase === 'off') set('off');
      else {
        set('leaving');
        timer = setTimeout(() => set('off'), TYPING_EXIT_MS);
      }
      return appeared;
    },
    dispose: () => clearTimeout(timer),
  };
}

/** Emojis cuya reacción es nueva o ha subido respecto a la lista anterior. */
export function freshReactions(previous: readonly Reaction[], next: readonly Reaction[]): string[] {
  const before = new Map(previous.map((reaction) => [reaction.emoji, reaction.count]));
  return next
    .filter((reaction) => reaction.count > (before.get(reaction.emoji) ?? 0))
    .map((reaction) => reaction.emoji);
}

/** Ancla el `transform-origin` de un panel flotante en el punto que lo abrió. */
export function setMotionOrigin(node: HTMLElement, x: number, y: number, pos: { left: number; top: number }): void {
  const clamp = (value: number, max: number): number => Math.min(max, Math.max(0, value));
  node.style.transformOrigin =
    `${clamp(x - pos.left, node.offsetWidth)}px ${clamp(y - pos.top, node.offsetHeight)}px`;
}

/** Igual que `setMotionOrigin`, tomando como punto el borde del ancla más cercano al panel. */
export function setMotionOriginFromRect(
  node: HTMLElement,
  rect: { left: number; right: number; top: number; bottom: number },
  pos: { left: number; top: number },
  align: 'start' | 'end' = 'start',
): void {
  setMotionOrigin(node, align === 'end' ? rect.right : rect.left,
    pos.top >= rect.top ? rect.bottom : rect.top, pos);
}
