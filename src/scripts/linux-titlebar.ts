/**
 * Barra de ventana propia en Linux: arrastre, botones en el orden del escritorio y bordes
 * para redimensionar. Solo existe si el backend creó la ventana sin decoración.
 */
import { getCurrentWindow } from '@tauri-apps/api/window';

export type WindowAction = 'minimize' | 'maximize' | 'close';

export interface ButtonLayout {
  left: WindowAction[];
  right: WindowAction[];
}

const ACTIONS: readonly string[] = ['minimize', 'maximize', 'close'];
const LABELS: Record<WindowAction, string> = {
  minimize: 'Minimizar',
  maximize: 'Maximizar o restaurar',
  close: 'Cerrar',
};
const ICONS: Record<WindowAction, string> = {
  minimize: 'M3 8h10',
  maximize: 'M3.5 3.5h9v9h-9z',
  close: 'M4 4l8 8M12 4l-8 8',
};
type Direction = 'North' | 'South' | 'East' | 'West' | 'NorthEast' | 'NorthWest' | 'SouthEast' | 'SouthWest';
const EDGES: [Direction, string, string][] = [
  ['North', 'top:0;left:8px;right:8px;height:4px', 'ns-resize'],
  ['South', 'bottom:0;left:8px;right:8px;height:4px', 'ns-resize'],
  ['West', 'left:0;top:8px;bottom:8px;width:4px', 'ew-resize'],
  ['East', 'right:0;top:8px;bottom:8px;width:4px', 'ew-resize'],
  ['NorthWest', 'top:0;left:0;width:8px;height:8px', 'nwse-resize'],
  ['NorthEast', 'top:0;right:0;width:8px;height:8px', 'nesw-resize'],
  ['SouthWest', 'bottom:0;left:0;width:8px;height:8px', 'nesw-resize'],
  ['SouthEast', 'bottom:0;right:0;width:8px;height:8px', 'nwse-resize'],
];

/** Interpreta `gtk-decoration-layout` («icon:minimize,maximize,close»). Sin botones, los de siempre. */
export function parseButtonLayout(value: string): ButtonLayout {
  const [left = '', right = ''] = value.split(':');
  const side = (text: string): WindowAction[] =>
    text.split(',').filter((name): name is WindowAction => ACTIONS.includes(name));
  const layout = { left: side(left), right: side(right) };
  if (!layout.left.includes('close') && !layout.right.includes('close')) {
    return { left: [], right: ['minimize', 'maximize', 'close'] };
  }
  return layout;
}

function run(action: WindowAction): void {
  const current = getCurrentWindow();
  const task = action === 'minimize'
    ? current.minimize()
    : action === 'maximize' ? current.toggleMaximize() : current.close();
  void task.catch(() => {});
}

function group(actions: WindowAction[]): HTMLElement {
  const box = document.createElement('div');
  for (const action of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.windowAction = action;
    button.setAttribute('aria-label', LABELS[action]);
    button.title = LABELS[action];
    button.innerHTML = `<svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="${ICONS[action]}"/></svg>`;
    button.addEventListener('click', () => run(action));
    box.append(button);
  }
  return box;
}

/** Franja superior desde la que se mueve la ventana. */
export const DRAG_HEIGHT = 56;
const INTERACTIVE = 'a,button,input,textarea,select,label,summary,dialog,[role="button"],[role="dialog"],'
  + '[role="tab"],[role="option"],[role="listbox"],[role="menu"],[contenteditable],[data-resize-edge]';

/** Solo huecos vacíos: ni controles ni texto que se pueda seleccionar. */
export function isDragSurface(target: Element, y: number): boolean {
  if (y >= DRAG_HEIGHT || target.closest(INTERACTIVE)) return false;
  return ![...target.childNodes].some((node) => node.nodeType === 3 && !!node.textContent?.trim());
}

function onDrag(event: MouseEvent): void {
  if (event.button !== 0 || event.defaultPrevented || !(event.target instanceof Element)) return;
  if (!isDragSurface(event.target, event.clientY)) return;
  event.preventDefault();
  const current = getCurrentWindow();
  void (event.detail === 2 ? current.toggleMaximize() : current.startDragging()).catch(() => {});
}

/** Hueco que hay que dejar en la esquina derecha: botones, separación y margen. */
export function cornerWidth(buttons: number): number {
  return buttons ? buttons * 28 + (buttons - 1) * 4 + 18 : 0;
}

function mount(layout: ButtonLayout): void {
  const bar = document.createElement('div');
  bar.id = 'linux-titlebar';
  const root = document.documentElement;
  root.style.setProperty('--linux-corner', `${cornerWidth(layout.right.length)}px`);
  root.classList.toggle('linux-controls-left', layout.left.length > 0);
  document.addEventListener('mousedown', onDrag);
  bar.append(group(layout.left), group(layout.right));
  document.body.append(bar);
  for (const [direction, box, cursor] of EDGES) {
    const edge = document.createElement('div');
    edge.dataset.resizeEdge = direction;
    // Por CSSOM: la CSP bloquea el atributo style.
    for (const rule of box.split(';')) {
      const [name = '', value = ''] = rule.split(':');
      edge.style.setProperty(name, value);
    }
    edge.style.cursor = cursor;
    edge.addEventListener('mousedown', (event) => {
      if (event.button === 0) void getCurrentWindow().startResizeDragging(direction).catch(() => {});
    });
    document.body.append(edge);
  }
}

const graphics = typeof window === 'undefined' ? undefined : window.__KIUB_GRAPHICS__;
if (graphics?.titlebar) mount(parseButtonLayout(graphics.buttons ?? ''));
