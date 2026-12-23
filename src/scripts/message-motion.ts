import type { Message, Reaction } from '../types/wa';

/** Un mensaje solo «llega» si es reciente; lo demás es historial. */
const RECENT_SECONDS = 120;
/** Un lote mayor es una carga o una resincronización, no una llegada. */
const MAX_ARRIVALS = 4;
/** Pasado este plazo, montar la fila es reciclarla y ya no se anima. */
const MARK_TTL_MS = 500;
export const TYPING_EXIT_MS = 150;
const EASE_ENTER = 'cubic-bezier(0.2, 0, 0, 1)';
/** Debe coincidir con el `@media` del panel de información (`ChatInfoPanel`). */
const PANEL_OVERLAY_QUERY = '(max-width: 1099.98px)';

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
  const from = kind === 'panel' && window.matchMedia(PANEL_OVERLAY_QUERY).matches ? 'translateX(100%)' : entry.from;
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
  const scroll = node.scrollTop;
  node.parentElement.appendChild(ghost);
  ghost.scrollTop = scroll;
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
