/**
 * Escena inventada para la prueba: una lista y una conversación con las mismas clases y
 * proporciones que las reales, virtualizadas igual. Nunca lee chats ni mensajes.
 */
import { computeVirtualWindow } from '../chats-logic';

const NAMES = ['Ana Ejemplo', 'Grupo de prueba', 'Luis Muestra', 'Equipo ficticio', 'Marta Demo'];
const TEXTS = [
  'Texto inventado para medir.',
  'Otra línea de prueba, algo más larga, que ocupa dos renglones en la burbuja del mensaje.',
  'Vale 👍',
  'Nos vemos mañana a las seis en el sitio de siempre; llevo lo que falta.',
];

function el(tag: string, className: string, text = ''): HTMLElement {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

function chatRow(index: number): HTMLElement {
  const row = el('div', `chat-row glass-row flex h-[68px] w-full items-center gap-gutter-md rounded-2xl px-gutter-md ${index === 2 ? 'glass-row-active' : ''}`);
  const avatar = el('span', 'flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-secondary-container text-on-secondary-container', String(index % 90));
  const body = el('span', 'flex min-w-0 flex-1 flex-col');
  const top = el('span', 'flex justify-between gap-2');
  top.append(el('span', 'truncate font-title text-title-md text-on-surface', NAMES[index % NAMES.length]), el('span', 'text-label-sm text-on-surface-variant', '14:32'));
  body.append(top, el('span', 'truncate text-body-sm text-on-surface-variant', TEXTS[index % TEXTS.length]));
  row.append(avatar, body);
  return row;
}

function message(index: number): HTMLElement {
  const own = index % 3 === 0;
  const row = el('div', `flex h-[76px] shrink-0 pb-[4px] ${own ? 'justify-end' : 'justify-start'}`);
  const bubble = el('div', `${own ? 'glass-bubble-out' : 'glass-bubble-in'} max-w-[70%] rounded-2xl px-gutter-md py-gutter-sm`);
  if (!own) bubble.append(el('span', 'block text-label-sm text-primary', NAMES[index % NAMES.length]));
  bubble.append(el('span', 'line-clamp-2 text-body-sm text-on-surface', TEXTS[index % TEXTS.length]), el('span', 'block text-right text-label-sm text-on-surface-variant', '09:15 ✓✓'));
  row.append(bubble);
  return row;
}

export interface VirtualList {
  scroller: HTMLElement;
  /** Desplaza y repinta las filas que entran, como la lista real. */
  scrollTo(top: number): void;
  max: number;
}

function virtualList(count: number, rowHeight: number, height: number, build: (index: number) => HTMLElement): VirtualList {
  const scroller = el('div', 'min-h-0 flex-1 overflow-y-auto px-gutter-md');
  const spacer = el('div', 'relative w-full');
  const rows = el('div', 'absolute inset-x-0 top-0 flex flex-col');
  spacer.style.height = `${count * rowHeight}px`;
  spacer.append(rows);
  scroller.append(spacer);
  let range = '';
  const paint = (top: number): void => {
    const win = computeVirtualWindow({ scrollTop: top, viewportHeight: height, count, rowHeight, overscan: 10 });
    const next = `${win.start}:${win.end}`;
    if (next === range) return;
    range = next;
    rows.replaceChildren(...Array.from({ length: win.end - win.start }, (_, i) => build(win.start + i)));
    rows.style.transform = `translateY(${win.start * rowHeight}px)`;
  };
  paint(0);
  return {
    scroller,
    max: Math.max(0, count * rowHeight - height),
    scrollTo(top) {
      scroller.scrollTop = top;
      paint(top);
    },
  };
}

export interface Scene {
  root: HTMLElement;
  list: VirtualList;
  chat: VirtualList;
  /** Cambia de sección, con la animación de entrada de la app. */
  switchSection(): void;
  /** Abre o cierra un menú emergente. */
  toggleMenu(): void;
  remove(): void;
}

export function buildScene(height: number): Scene {
  const root = el('div', 'glass-window text-on-surface');
  root.id = 'linux-perf';
  const left = el('aside', 'glass-panel flex min-h-0 flex-col border-r border-outline-variant');
  const right = el('section', 'glass-main relative flex min-h-0 flex-col');
  const list = virtualList(300, 68, height, chatRow);
  const chat = virtualList(600, 76, height - 64, message);
  left.append(el('header', 'glass-bar p-gutter-md font-title text-title-lg', 'Prueba con datos inventados'), list.scroller);
  right.append(el('header', 'glass-bar h-16 shrink-0 p-gutter-md', 'Conversación inventada'), chat.scroller);
  root.append(left, right);
  document.body.append(root);
  let section = false;
  let menu: HTMLElement | null = null;
  return {
    root,
    list,
    chat,
    switchSection() {
      section = !section;
      right.hidden = section;
      left.classList.remove('motion-section-enter');
      void left.offsetWidth;
      left.classList.add('motion-section-enter');
      left.style.gridColumn = section ? '1 / -1' : '';
    },
    toggleMenu() {
      if (menu) {
        menu.remove();
        menu = null;
        return;
      }
      menu = el('div', 'glass-menu motion-popup absolute right-8 top-20 z-10 flex w-56 flex-col gap-1 rounded-2xl p-2 shadow-lg');
      menu.append(...['Responder', 'Reenviar', 'Destacar', 'Copiar', 'Información', 'Eliminar'].map((label) => el('div', 'rounded-lg p-2 text-body-sm', label)));
      root.append(menu);
    },
    remove: () => root.remove(),
  };
}
