import { tick, untrack } from 'svelte';
import { SvelteMap } from 'svelte/reactivity';
import { cancelSmoothWheel, smoothWheelTarget } from './smooth-wheel';
import { isLinux, perFrame } from './linux-lite';
import { createRowSizes } from './conversation-row-sizes';
import { lastViewport, rememberViewport, saveHeights, savedHeights } from './conversation-heights';
import { stableAnchor } from './group-authors';
import { centeredScrollTop, findMessageRow } from './conversation-jump';
import { createJumpFeedback } from './conversation-jump-feedback.svelte';
import { pickScrollAnchor, type ScrollAnchor } from './conversation-logic';
import { canAskPhoneOlder, type OlderPhase } from './conversation-older';
import { currentTextScale, textScaleFactor, type TextScale } from './text-scale';
import type { ConversationRow } from './conversation-rows';
import { rowKeys, type RowLayout } from './message-list-window';

export interface MessageListScrollOptions {
  getChatJid: () => string;
  getScroller: () => HTMLDivElement | null;
  getRows: () => readonly ConversationRow[];
  getHeights: () => readonly number[];
  getLayout: () => RowLayout;
  loadingOlder: () => boolean;
  hasMore: () => boolean;
  olderPhase: () => OlderPhase;
  onloadolder: () => void;
  onaround: (id: string) => Promise<boolean>;
  textScale: () => TextScale;
  /** Alto reservado al final de la lista (barra de deshacer visible). */
  getBottomInset?: () => number;
  /** Hueco reservado al final; seguir su alta animada mantiene el fondo pegado abajo. */
  getBottomSpacer?: () => HTMLElement | null;
}

/**
 * Desplazamiento de la lista virtual: apertura al final, anclaje al cargar o medir,
 * carga de mensajes antiguos y salto a un mensaje. El efecto de anclaje vive en
 * MessageList para aplicar `resolveAnchoredScrollTop` sobre `layout`.
 */
export function createMessageListScroll(options: MessageListScrollOptions) {
  // Apertura abajo, margen diferido y alturas recordadas: solo Linux; macOS abre como siempre.
  const LINUX = isLinux();
  const OVERSCAN = LINUX ? 6 : 3;
  const LOAD_OLDER_MARGIN = 1;
  const OLDER_SLOT_PX = 40;
  const onScroll = perFrame(() => handleScroll());

  let scrollTop = $state(0);
  // Hasta colocar el desplazamiento se pintan las filas del final, que es donde se abre.
  let positioned = $state(!LINUX);
  const start = LINUX ? lastViewport() : { width: 720, height: 600 };
  let viewportHeight = $state(start.height);
  let viewportWidth = $state(start.width);
  // El primer fotograma del chat lleva solo lo visible; el margen llega en el siguiente hueco.
  let overscan = $state(LINUX ? 0 : OVERSCAN);
  let atBottom = $state(true);
  // Posición del scroll cuando se fijó el fondo; sirve para distinguir un
  // evento causado por el cambio de layout de uno en el que la persona sube.
  let pinnedTop = 0;
  // Cada lista es de un solo chat (`{#key}`): sus alturas se recuperan y se guardan al salir.
  const jid = untrack(() => options.getChatJid());
  const openScale = textScaleFactor(currentTextScale());
  const measured = new SvelteMap<string, number>(LINUX ? savedHeights(jid, start.width, openScale) : []);
  let scrollAnchor: ScrollAnchor | null = null;
  let olderPending = false;
  let initialised = false;
  const jumpFeedback = createJumpFeedback();

  const rowSizes = createRowSizes(measured, () => { if (initialised && atBottom) scrollToBottom(); });

  async function jumpToMessage(id: string): Promise<void> {
    const el = options.getScroller();
    let index = findMessageRow(options.getRows(), id);
    jumpFeedback.clearHighlight();
    if (index < 0 && await options.onaround(id)) {
      await tick();
      index = findMessageRow(options.getRows(), id);
    }
    const rows = options.getRows();
    if (index < 0 || !el) {
      jumpFeedback.showNotice();
      return;
    }
    const row = rows[index];
    if (!row) {
      jumpFeedback.showNotice();
      return;
    }
    const heights = options.getHeights();
    const layout = options.getLayout();
    const height = heights[index] ?? 0;
    const offset = layout.out[index] ?? 0;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    const target = centeredScrollTop(offset + OLDER_SLOT_PX, height, el.clientHeight, maxScroll);
    cancelSmoothWheel(el);
    el.scrollTop = target;
    const actual = el.scrollTop;
    scrollTop = actual;
    atBottom = el.scrollHeight - actual - el.clientHeight < 64;
    if (atBottom) pinnedTop = actual;
    scrollAnchor = { key: row.key, offset: offset - actual };
    await jumpFeedback.highlight(row.key, el);
  }

  function scrollToBottom(): void {
    const el = options.getScroller();
    if (!el) return;
    scrollAnchor = null;
    cancelSmoothWheel(el);
    el.scrollTop = el.scrollHeight;
    scrollTop = el.scrollTop;
    pinnedTop = el.scrollTop;
    atBottom = true;
  }

  function loadOlder(): void {
    const el = options.getScroller();
    if (
      !canAskPhoneOlder(options.olderPhase(), options.hasMore()) ||
      options.loadingOlder() || olderPending || !el
    ) return;
    const rows = options.getRows();
    const layout = options.getLayout();
    const top = el.scrollTop;
    scrollAnchor = stableAnchor(rows, layout.out, top, pickScrollAnchor(rowKeys(rows), layout.out, top))
      ?? scrollAnchor;
    olderPending = true;
    options.onloadolder();
  }

  function handleScroll(): void {
    const el = options.getScroller();
    if (!el) return;
    const rows = options.getRows();
    const layout = options.getLayout();
    const rawTop = el.scrollTop;
    const previousTop = scrollTop;
    const distance = el.scrollHeight - (smoothWheelTarget(el) ?? rawTop) - el.clientHeight;
    if (distance > 0 && atBottom && rawTop >= pinnedTop - 1) {
      // El ancho o el contenido crecieron y el evento llega sin que la persona
      // se haya movido: si estaba abajo, sigue abajo.
      scrollTop = rawTop;
      scrollToBottom();
      return;
    }
    if (distance < 64) {
      scrollTop = rawTop;
      atBottom = true;
      pinnedTop = rawTop;
      scrollAnchor = null;
    } else {
      scrollTop = rawTop;
      atBottom = false;
      // Un eco del scroll programático (mismo top) no reemplaza el ancla aunque
      // el layout haya cambiado entre medias; así no deriva al medir las filas.
      if (rawTop !== previousTop || scrollAnchor === null) {
        scrollAnchor = stableAnchor(
          rows, layout.out, rawTop, pickScrollAnchor(rowKeys(rows), layout.out, rawTop),
        );
      }
    }
    const threshold = Math.max(96, el.clientHeight * LOAD_OLDER_MARGIN);
    if (
      canAskPhoneOlder(options.olderPhase(), options.hasMore()) && !options.loadingOlder() && !olderPending &&
      options.olderPhase() !== 'requesting' &&
      rawTop < threshold && (!atBottom || rawTop <= 0)
    ) {
      loadOlder();
    }
  }

  /**
   * Registra los efectos en el mismo orden que tenía el componente: este se llama
   * justo después del efecto de anclaje de MessageList.
   */
  function startEffects(): void {
    $effect(() => {
      if (!options.loadingOlder() && olderPending) olderPending = false;
    });

    $effect(() => {
      const el = options.getScroller();
      const total = options.getLayout().total;
      if (!el || options.getRows().length === 0 || total <= 0) return;
      if (initialised && !atBottom) return;
      // Ya, para que entrada y desplazamiento salgan en el mismo cuadro; y otra vez al siguiente.
      if (initialised) scrollToBottom();
      // Primer pintado ya abajo, sin leer el diseño: el navegador recorta al máximo.
      else if (LINUX) el.scrollTop = 1e7;
      requestAnimationFrame(() => {
        const node = options.getScroller();
        if (!node) return;
        node.scrollTop = node.scrollHeight;
        scrollTop = node.scrollTop;
        pinnedTop = node.scrollTop;
        initialised = true;
        positioned = true;
      });
    });

    $effect(() => {
      const el = options.getScroller();
      if (!el) return;
      viewportHeight = el.clientHeight;
      viewportWidth = el.clientWidth;
      const observer = new ResizeObserver(() => {
        const nextHeight = el.clientHeight;
        const nextWidth = el.clientWidth;
        if (initialised && nextWidth > 0 && nextWidth !== viewportWidth) {
          // Las alturas medidas valen para su ancho: al cambiar el ancho se
          // descartan y la lista usa las estimadas al nuevo ancho hasta medir.
          const rows = options.getRows();
          if (!atBottom && rows.length > 0) {
            const offsets = options.getLayout().out;
            scrollAnchor = stableAnchor(
              rows,
              offsets,
              el.scrollTop,
              pickScrollAnchor(rowKeys(rows), offsets, el.scrollTop),
            );
          }
          measured.clear();
        }
        viewportHeight = nextHeight;
        viewportWidth = nextWidth;
        rememberViewport(viewportWidth, viewportHeight);
        // La bandeja o la respuesta encogen el área: quien estaba al final sigue al final.
        if (initialised && atBottom) scrollToBottom();
      });
      observer.observe(el);
      return () => observer.disconnect();
    });

    // La barra de deshacer reserva su alto al final: si se estaba abajo se sigue abajo;
    // si se leía más arriba, el contenido visible no se mueve.
    let appliedInset = 0;
    $effect(() => {
      const next = Math.max(0, Math.round(options.getBottomInset?.() ?? 0));
      if (next === appliedInset) return;
      appliedInset = next;
      if (initialised && atBottom) scrollToBottom();
    });

    $effect(() => {
      const el = options.getScroller();
      const spacer = options.getBottomSpacer?.() ?? null;
      if (!el || !spacer || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => {
        if (initialised && atBottom) {
          el.scrollTop = el.scrollHeight;
          scrollTop = el.scrollTop;
        }
      });
      observer.observe(spacer);
      return () => observer.disconnect();
    });
  }

  /** En Linux el margen de filas llega en el siguiente hueco tras el primer fotograma. */
  function expandOverscanSoon(): () => void {
    let fill: ReturnType<typeof setTimeout> | undefined;
    const frame = LINUX
      ? requestAnimationFrame(() => { fill = setTimeout(() => { overscan = OVERSCAN; }, 0); })
      : 0;
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(fill);
    };
  }

  function dispose(): void {
    if (LINUX) saveHeights(jid, viewportWidth, textScaleFactor(options.textScale()), measured);
    rowSizes.dispose();
    jumpFeedback.dispose();
  }

  return {
    get scrollTop() { return scrollTop; },
    set scrollTop(value: number) { scrollTop = value; },
    get atBottom() { return atBottom; },
    get positioned() { return positioned; },
    get viewportWidth() { return viewportWidth; },
    get viewportHeight() { return viewportHeight; },
    get overscan() { return overscan; },
    get measured() { return measured; },
    get initialised() { return initialised; },
    get anchor(): ScrollAnchor | null { return scrollAnchor; },
    set anchor(value: ScrollAnchor | null) { scrollAnchor = value; },
    get notice() { return jumpFeedback.notice; },
    get highlightKey() { return jumpFeedback.highlightKey; },
    onScroll,
    measure: rowSizes.measure,
    jumpToMessage,
    scrollToBottom,
    startEffects,
    expandOverscanSoon,
    dispose,
  };
}
