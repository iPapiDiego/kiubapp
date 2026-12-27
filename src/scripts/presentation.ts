/**
 * Modo presentación: tapa nombres, fotos, mensajes y avisos sin mover nada.
 * El estado se aplica antes del primer pintado en public/theme-init.js; aquí se
 * conecta con el atajo, Ajustes > Privacidad, el indicador y los avisos de Rust.
 */
import { mount } from 'svelte';
import PresentationIndicator from '../components/whatsapp/presentation/PresentationIndicator.svelte';
import { detectPlatform, isTauriRuntime } from '../lib/platform';
import { getPresentationMode, setPresentationMode } from '../lib/tauri/presentation';
import type { PresentationSnapshot } from '../types/presentation';
import { registerCommand, type PaletteCommandInput } from './command-registry';
import {
  isPresentationShortcut,
  parsePresentation,
  presentationValue,
  PRESENTATION_ATTR,
  PRESENTATION_EVENT,
  PRESENTATION_KEY,
  PresentationController,
} from './presentation-state';
import { presentationSnapshot, publishPresentation, subscribePresentation } from './presentation-store';
import { createTitleShield } from './presentation-titles';

export { isPresentationShortcut, parsePresentation, reconcilePresentationStart } from './presentation-state';
export { presentationSnapshot, subscribePresentation };
export type { PresentationSnapshot };

const native = isTauriRuntime();

function readStored(): boolean {
  try {
    return parsePresentation(localStorage.getItem(PRESENTATION_KEY));
  } catch {
    return false;
  }
}

function writeStored(active: boolean): void {
  try {
    localStorage.setItem(PRESENTATION_KEY, presentationValue(active));
  } catch {
    // Sin almacenamiento local el modo sigue activo durante esta sesión.
  }
}

// Los `title` nativos muestran el nombre al pasar el ratón; se ocultan mientras
// el modo está activo (aria-label no se toca: lector de pantalla igual).
const titleShield = typeof document !== 'undefined' ? createTitleShield(document) : null;

function applyToDocument(active: boolean): void {
  document.documentElement.setAttribute(PRESENTATION_ATTR, presentationValue(active));
  const toggle = document.getElementById('presentation-toggle');
  if (toggle) toggle.setAttribute('aria-checked', String(active));
  if (active) titleShield?.start();
  else titleShield?.stop();
}

function publish(snapshot: PresentationSnapshot): void {
  applyToDocument(snapshot.active);
  const toggle = document.getElementById('presentation-toggle') as HTMLButtonElement | null;
  if (toggle) toggle.disabled = snapshot.pending;
  const message = document.getElementById('presentation-message');
  if (message) {
    message.textContent = snapshot.error ?? '';
    message.classList.toggle('text-error', Boolean(snapshot.error));
    message.classList.toggle('text-on-surface-variant', !snapshot.error);
  }
  publishPresentation(snapshot);
  window.dispatchEvent(new CustomEvent(PRESENTATION_EVENT, { detail: snapshot }));
}

const controller = new PresentationController({
  readLocal: readStored,
  writeLocal: writeStored,
  apply: applyToDocument,
  readRemote: () => (native ? getPresentationMode() : Promise.resolve(readStored())),
  writeRemote: (active) => (native ? setPresentationMode(active) : Promise.resolve(active)),
  notify: publish,
});

/** Activa o desactiva el modo presentación (atajo, ajustes y paleta). */
export function togglePresentation(): Promise<PresentationSnapshot> {
  return controller.toggle();
}

/** Lo apaga de forma explícita; si Rust falla, sigue tapado y lo explica. */
export function turnOffPresentation(): Promise<PresentationSnapshot> {
  return controller.turnOff();
}

export function setPresentation(active: boolean): Promise<PresentationSnapshot> {
  return controller.setActive(active);
}

/** Acción de la paleta Cmd/Ctrl+K para activar o apagar el modo presentación. */
export const PRESENTATION_COMMAND: PaletteCommandInput = {
  id: 'action:presentation-mode',
  title: 'Modo presentación',
  subtitle: 'Tapa nombres, fotos, mensajes y avisos',
  group: 'action',
  icon: 'visibility_off',
  keywords: ['presentacion', 'modo presentacion', 'privacidad', 'ocultar', 'tapado', 'apagar'],
  run: async () => {
    await controller.toggle();
  },
};

let started = false;

function mountIndicator(): void {
  if (!document.body || document.getElementById('presentation-indicator-root')) return;
  const host = document.createElement('div');
  host.id = 'presentation-indicator-root';
  document.body.append(host);
  mount(PresentationIndicator, {
    target: host,
    props: { onoff: () => turnOffPresentation() },
  });
}

/** Conecta el modo presentación una sola vez al arrancar la página. */
export function setupPresentation(): void {
  if (started) return;
  started = true;
  mountIndicator();
  subscribePresentation((snapshot) => {
    const toggle = document.getElementById('presentation-toggle') as HTMLButtonElement | null;
    if (toggle) toggle.setAttribute('aria-checked', String(snapshot.active));
    const message = document.getElementById('presentation-message');
    if (message) message.textContent = snapshot.error ?? '';
  });
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (!isPresentationShortcut(event, detectPlatform())) return;
    event.preventDefault();
    if (!event.repeat) void togglePresentation();
  });
  const toggle = document.getElementById('presentation-toggle');
  toggle?.addEventListener('click', () => {
    const next = toggle.getAttribute('aria-checked') !== 'true';
    void (next ? togglePresentation() : turnOffPresentation());
  });
  const unregister = registerCommand(PRESENTATION_COMMAND);
  window.addEventListener('pagehide', unregister, { once: true });
  void controller.start();
}

if (typeof document !== 'undefined') setupPresentation();
