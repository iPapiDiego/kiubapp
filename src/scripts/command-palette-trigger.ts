import type { AppPlatform } from '../types';
import type { Chat } from '../types/wa';
import { openBesideFromPalette } from './split-actions';

export interface ShortcutLike {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  defaultPrevented?: boolean;
  preventDefault?: () => void;
  stopPropagation?: () => void;
}

/** Cmd+K en macOS y Ctrl+K en Linux, sin modificadores extra ni repeticiones. */
export function isPaletteShortcut(event: ShortcutLike, platform: AppPlatform): boolean {
  if (event.defaultPrevented || event.altKey || event.shiftKey || event.repeat || event.isComposing) {
    return false;
  }
  const modifier =
    platform === 'macos'
      ? event.metaKey === true && event.ctrlKey !== true
      : event.ctrlKey === true && event.metaKey !== true;
  if (!modifier) return false;
  return event.key.toLowerCase() === 'k';
}

/** Cmd/Ctrl+Intro sobre un chat de la paleta: abrir al lado (si el interruptor está activo). */
export function openChatBesideFromPalette(
  chat: Chat,
  event: ShortcutLike,
  platform: AppPlatform,
): boolean {
  return openBesideFromPalette(chat, event, platform);
}

/** Capa visible que impide abrir la paleta encima (diálogos, menús, avisos). */
const LAYERS = 'dialog[open], [role="dialog"], [role="alertdialog"], [role="menu"]';

function layerVisible(layer: Element): boolean {
  const element = layer as HTMLElement;
  if (element.hidden === true) return false;
  if (typeof element.getClientRects === 'function') return element.getClientRects().length > 0;
  return !element.hasAttribute?.('hidden');
}

/**
 * Comprueba si la paleta puede abrirse: app desbloqueada, sin pantalla de
 * almacenamiento, sin un diálogo o menú nativo abierto y sin el shell inerte.
 */
export function canOpenPalette(doc: Document | null | undefined): boolean {
  if (!doc) return false;
  const root = doc.documentElement;
  if (!root || root.dataset?.locked !== 'false') return false;
  const shell = doc.getElementById?.('app-shell') as HTMLElement | null;
  if (shell?.inert === true) return false;
  const lockScreen = doc.getElementById?.('lock-screen') as HTMLElement | null;
  if (lockScreen && !lockScreen.hidden) return false;
  const storageGate = doc.getElementById?.('storage-gate') as HTMLElement | null;
  if (storageGate && !storageGate.hidden) return false;
  const layers = doc.querySelectorAll?.(LAYERS);
  if (!layers) return true;
  for (const layer of Array.from(layers)) {
    if (layer.id === 'command-palette') continue;
    if (layerVisible(layer)) return false;
  }
  return true;
}

let toggleHandler: (() => boolean) | null = null;

/** Conecta el atajo global con la paleta montada; devuelve cómo desconectarlo. */
export function setPaletteToggleHandler(handler: (() => boolean) | null): () => void {
  toggleHandler = handler;
  return () => {
    if (toggleHandler === handler) toggleHandler = null;
  };
}

/**
 * Atiende el atajo si la paleta está montada y puede abrirse o cerrarse. Solo
 * entonces consume el evento: si está bloqueada no roba el atajo a nadie.
 */
export function handlePaletteShortcut(event: ShortcutLike, platform: AppPlatform): boolean {
  if (!isPaletteShortcut(event, platform) || !toggleHandler) return false;
  const handled = toggleHandler();
  if (!handled) return false;
  event.preventDefault?.();
  event.stopPropagation?.();
  return true;
}
