import type { Message, Reaction } from '../types/wa';
import { infoPanelFloatsFor } from './info-panel-layout';

/** Un mensaje solo «llega» si es reciente; lo demás es historial. */
const RECENT_SECONDS = 120;
/** Un lote mayor es una carga o una resincronización, no una llegada. */
const MAX_ARRIVALS = 4;
/** Pasado este plazo, montar la fila es reciclarla y ya no se anima. */
const MARK_TTL_MS = 500;
export const TYPING_EXIT_MS = 150;
/** Debe coincidir con `--motion-message` (`motion.css`). */
export const ENTER_MS = 200;
/** Margen tras `ENTER_MS` para retirar la entrada si el motor no avisa. */
const ENTER_GRACE_MS = 80;
const EASE_ENTER = 'cubic-bezier(0.2, 0, 0, 1)';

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
): { animate: string[]; incoming: boolean; renamed: [string, string][]; snapshot: MotionSnapshot } {
  const { messages } = input;
  const snapshot: MotionSnapshot = {
    chat: input.chat,
    jid: messages[0]?.chat_jid ?? null,
    ids: new Set(messages.map((message) => message.id)),
    ownIds: messages.filter((message) => message.from_me).map((message) => message.id),
    settled: !input.loading && !input.historical,
  };
  const none = { animate: [], incoming: false, renamed: [], snapshot };
  if (!previous?.settled || !snapshot.settled || previous.chat !== snapshot.chat) return none;
  if (previous.jid && snapshot.jid && previous.jid !== snapshot.jid) return none;
  const added = messages.filter((message) =>
    !previous.ids.has(message.id) && message.kind !== 'waiting' && message.kind !== 'system');
  const recent = added.filter((message) => input.nowSeconds - message.timestamp <= RECENT_SECONDS);
  const incoming = recent.some((message) => !message.from_me);
  if (!input.atBottom || added.length > MAX_ARRIVALS) return { ...none, incoming };
  // Si desaparece un mensaje propio y entra otro, es la confirmación (cambio de id).
  const gone = previous.ownIds.filter((id) => !snapshot.ids.has(id));
  const own = added.filter((message) => message.from_me);
  const renamed = gone.length === own.length
    ? own.map((message, index): [string, string] => [gone[index] as string, message.id])
    : [];
  const animate = recent
    .filter((message) => !(message.from_me && gone.length > 0))
    .map((message) => message.id);
  return { animate, incoming, renamed, snapshot };
}

/** Guarda las marcas de entrada hasta que la fila se monta; cada una sirve una vez. */
export function createMessageMotion(clock: () => number = Date.now) {
  let snapshot: MotionSnapshot | null = null;
  /** `since`: inicio de una entrada ya empezada que la fila nueva debe continuar. */
  const marks = new Map<string, { until: number; since?: number }>();
  const started = new Map<string, number>();
  const mark = (id: string, since?: number): void => { marks.set(id, { until: clock() + MARK_TTL_MS, since }); };
  /** `false` si la fila no debe entrar; si no, los ms de entrada ya transcurridos. */
  const enter = (ids: readonly string[]): number | false => {
    const now = clock();
    const found = ids.map((id) => marks.get(id));
    ids.forEach((id) => marks.delete(id));
    if (ids.length === 0 || !found.every((item) => item && item.until >= now)) return false;
    const since = found[0]?.since ?? now;
    for (const [id, at] of started) if (now - at >= ENTER_MS) started.delete(id);
    ids.forEach((id) => started.set(id, since));
    return now - since;
  };
  return {
    mark,
    enter,
    /** Devuelve `true` si en esta actualización entró un mensaje ajeno. */
    observe(input: MotionInput): boolean {
      const next = decideArrivals(snapshot, input);
      snapshot = next.snapshot;
      next.animate.forEach((id) => mark(id));
      // La confirmación remonta la fila con otro id: la entrada sigue donde iba.
      for (const [from, to] of next.renamed) {
        const since = started.get(from);
        if (since !== undefined && clock() - since < ENTER_MS) mark(to, since);
      }
      return next.incoming;
    },
    /** `true` solo si todos los ids de la fila acaban de llegar. */
    take: (ids: readonly string[]): boolean => enter(ids) !== false,
  };
}

/**
 * Acción de fila: aplica la entrada y la retira pase lo que pase (fin, cancelación
 * al ocultar la vista, plazo o destrucción), para que nunca se repita.
 */
export function enterRow(node: HTMLElement, params: { take: () => boolean | number; className: string }) {
  const elapsed = params.take();
  if (elapsed === false) return;
  const done = typeof elapsed === 'number' ? elapsed : 0;
  if (done > 0) node.style.setProperty('--msg-delay', `-${done}ms`);
  node.classList.add(params.className);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finish = (): void => {
    clearTimeout(timer);
    node.classList.remove(params.className);
    node.style.removeProperty('--msg-delay');
    node.removeEventListener('animationend', ended);
    node.removeEventListener('animationcancel', ended);
  };
  // Los hijos también emiten estos eventos: solo cuenta la entrada.
  const ended = (event: AnimationEvent): void => {
    if (event.animationName.startsWith('msg-in')) finish();
  };
  node.addEventListener('animationend', ended);
  node.addEventListener('animationcancel', ended);
  timer = setTimeout(finish, ENTER_MS - done + ENTER_GRACE_MS);
  return { destroy: finish };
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
      // Otra actualización durante la salida no debe reiniciar su plazo.
      if (!typing && !instant && phase === 'leaving') return false;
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

export function reducedMotion(): boolean {
  return typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;
}

export type EntryKind = 'chat' | 'bar' | 'card' | 'panel';

const ENTRIES: Record<EntryKind, { from: string; ms: number }> = {
  chat: { from: 'translateY(8px)', ms: 220 },
  bar: { from: 'translateY(8px)', ms: 200 },
  card: { from: 'scale(0.9)', ms: 200 },
  panel: { from: 'translateX(40px)', ms: 240 },
};

/**
 * Acción: entrada única al montar. Va por WAAPI y no por clase CSS porque una
 * animación CSS se repetiría cada vez que la vista vuelve de estar oculta.
 */
export function enterOnce(node: HTMLElement, kind: EntryKind): void {
  if (kind === 'panel') clearPanelGhosts();
  if (reducedMotion() || !node.animate) return;
  const entry = ENTRIES[kind];
  const from = kind === 'panel' && infoPanelFloatsFor(node) ? 'translateX(100%)' : entry.from;
  node.animate([{ opacity: 0, transform: from }, { opacity: 1, transform: 'none' }],
    { duration: entry.ms, easing: EASE_ENTER, fill: 'backwards' });
}

const panelGhosts = new Set<HTMLElement>();

export function clearPanelGhosts(): void {
  panelGhosts.forEach((ghost) => ghost.remove());
  panelGhosts.clear();
}

/**
 * Salida del panel derecho: el panel real se desmonta al momento (foco y Esc no
 * esperan) y una copia inerte se desliza encima. Bloqueado no se copia nada.
 */
export function leaveAsGhost(node: HTMLElement): void {
  if (reducedMotion() || document.documentElement.dataset.locked === 'true') return;
  if (!node.animate || !node.parentElement || node.getClientRects().length === 0) return;
  const ghost = node.cloneNode(true) as HTMLElement;
  ghost.dataset.ghost = 'true';
  ghost.inert = true;
  ghost.setAttribute('aria-hidden', 'true');
  ghost.removeAttribute('aria-label');
  ghost.querySelectorAll('[id]').forEach((child) => child.removeAttribute('id'));
  ghost.style.cssText += `;position:absolute;top:0;right:0;bottom:0;width:${node.offsetWidth}px;`
    + 'z-index:30;pointer-events:none';
  const scroll = (node.querySelector<HTMLElement>('[data-chat-info-scroll]') ?? node).scrollTop;
  node.parentElement.appendChild(ghost);
  (ghost.querySelector<HTMLElement>('[data-chat-info-scroll]') ?? ghost).scrollTop = scroll;
  panelGhosts.add(ghost);
  const done = (): void => { ghost.remove(); panelGhosts.delete(ghost); };
  const exit = ghost.animate([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(40px)' }],
    { duration: 170, easing: 'cubic-bezier(0.3, 0, 1, 1)', fill: 'forwards' });
  exit.onfinish = done;
  exit.oncancel = done;
}

/** Imágenes que ya aparecieron: una fila reciclada no vuelve a fundirse. */
const seenImages = new Set<string>();
const SEEN_LIMIT = 4000;

/** Acción de `<img>`: fundido la primera vez que carga en esta sesión. */
export function fadeInOnce(node: HTMLImageElement, key: string) {
  if (seenImages.has(key)) return;
  const show = (): void => {
    if (seenImages.size >= SEEN_LIMIT) seenImages.clear();
    seenImages.add(key);
    if (!reducedMotion()) node.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' });
  };
  if (node.complete && node.naturalWidth > 0) return void show();
  node.addEventListener('load', show, { once: true });
  return { destroy: () => node.removeEventListener('load', show) };
}

/** Transición de Svelte para «Ir al final»: entra y sale sin mover nada. */
export function popButton(_node: Element) {
  return {
    duration: reducedMotion() ? 0 : 160,
    css: (t: number): string => `opacity: ${t}; transform: scale(${0.8 + 0.2 * t})`,
  };
}
