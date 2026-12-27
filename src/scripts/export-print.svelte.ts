/**
 * Estado y ciclo de vida de «Exportar a PDF».
 *
 * Prepara el documento con fotos locales ya descargadas (vista previa u
 * original de la caché privada) o, si no lo están, con la miniatura incrustada
 * a tamaño natural; nunca descarga nada. Monta la zona de impresión y llama al
 * comando que abre el diálogo del sistema.
 *
 * `Webview::print()` vuelve antes de que el diálogo lea el contenido y el
 * motor puede seguir generando páginas después de `afterprint` o de recuperar
 * el foco. Por eso esas señales (y la salida de `matchMedia('print')`) solo
 * programan el borrado 60 s después; un nuevo blur, `beforeprint` o la entrada
 * en modo impresión lo cancela. El tope máximo es de 30 minutos. Bloqueo,
 * cambio de cuenta, modo presentación, cierre de página y fallo borran al
 * instante. Durante la gracia, una nueva exportación reemplaza a la anterior;
 * solo se ignora el doble clic durante «preparing» y el primer segundo.
 */
import { tick } from 'svelte';
import { isTauriRuntime } from '../lib/platform';
import { exportPdfPrint } from '../lib/tauri/export-pdf';
import { exportPhotoCached } from '../lib/tauri/export-photo';
import type { ExportDocument, ExportPhotoInput } from '../types/export';
import type { Message } from '../types/wa';
import { onAccountChange } from './account-reset';
import * as conversationBus from './conversation-bus';
import { loadThumbnail, predecodeImage } from './conversation-media';
import {
  buildExportDocument, EXPORT_EMPTY_MESSAGE, EXPORT_UNAVAILABLE_MESSAGE, exportBlockedReason,
} from './export-model';
import { prepareLocalPhoto } from './export-photo';
import { messageSelection } from './message-selection.svelte';
import { presentationSnapshot } from './presentation-store';

export type ExportPhase = 'idle' | 'preparing' | 'printing';

/** Márgenes del ciclo de vida (en milisegundos). */
export const EXPORT_FINISH_DELAYS = {
  /** Tras afterprint, foco o salida de print se espera este margen antes de borrar. */
  grace: 60_000,
  /** Tope de seguridad para no dejar la zona preparada para siempre. */
  maxOpen: 30 * 60 * 1000,
  /** Doble clic ignorado durante el primer segundo de impresión. */
  restartGuard: 1_000,
} as const;

/** Fotos que se consultan o decodifican a la vez como máximo. */
export const EXPORT_PHOTO_CONCURRENCY = 3;

let phase = $state<ExportPhase>('idle');
let current = $state.raw<ExportDocument | null>(null);
let notice = $state.raw<{ text: string; error: boolean } | null>(null);
let running = 0;
let graceTimer: ReturnType<typeof setTimeout> | undefined;
let maxTimer: ReturnType<typeof setTimeout> | undefined;
let printMediaSeen = false;
let printStartedAt = 0;
let listening = false;

/** Estado reactivo que lee la zona de impresión. */
export const exportState = {
  get phase() { return phase; },
  get document() { return current; },
  get notice() { return notice; },
  get busy() { return phase !== 'idle'; },
};

/** Cierra el aviso visible de bloqueo o error. */
export function dismissExportNotice(): void {
  notice = null;
}

function showNotice(text: string): void {
  notice = { text, error: true };
}

function busy(): boolean {
  return phase !== 'idle';
}

function dataset(): { presentation?: string; locked?: string } {
  if (typeof document === 'undefined') return {};
  return document.documentElement?.dataset ?? {};
}

function clearTimers(): void {
  if (graceTimer !== undefined) clearTimeout(graceTimer);
  if (maxTimer !== undefined) clearTimeout(maxTimer);
  graceTimer = undefined;
  maxTimer = undefined;
}

function cancelGrace(): void {
  if (graceTimer !== undefined) clearTimeout(graceTimer);
  graceTimer = undefined;
}

/** Borra la zona y cancela cualquier trabajo en curso. */
function cleanup(): void {
  running += 1;
  clearTimers();
  printMediaSeen = false;
  printStartedAt = 0;
  phase = 'idle';
  current = null;
  notice = null;
}

function scheduleGrace(token: number): void {
  if (token !== running || phase !== 'printing') return;
  cancelGrace();
  graceTimer = setTimeout(() => {
    graceTimer = undefined;
    if (token === running && phase === 'printing') cleanup();
  }, EXPORT_FINISH_DELAYS.grace);
}

function onAfterPrint(): void {
  if (phase === 'printing') scheduleGrace(running);
}

function onBeforePrint(): void {
  if (phase === 'printing') cancelGrace();
}

function onBlur(): void {
  if (phase === 'printing') cancelGrace();
}

function onFocus(): void {
  if (phase === 'printing') scheduleGrace(running);
}

function onPageHide(): void {
  if (busy()) cleanup();
}

function onLockEvent(event: Event): void {
  const detail = (event as CustomEvent<{ locked?: boolean }>).detail;
  if (detail?.locked !== false) cleanup();
}

function onPresentationEvent(event: Event): void {
  const detail = (event as CustomEvent<{ active?: boolean }>).detail;
  if (detail?.active !== false) cleanup();
}

function setupPrintMedia(): void {
  if (typeof window.matchMedia !== 'function') return;
  try {
    const query = window.matchMedia('print');
    const onChange = (event: { matches: boolean }): void => {
      if (event.matches) {
        printMediaSeen = true;
        if (phase === 'printing') cancelGrace();
        return;
      }
      if (printMediaSeen && phase === 'printing') {
        printMediaSeen = false;
        scheduleGrace(running);
      }
    };
    if (typeof query.addEventListener === 'function') query.addEventListener('change', onChange);
    else if (typeof query.addListener === 'function') query.addListener(onChange);
  } catch {
    // Sin consulta de medio de impresión quedan afterprint, foco y plazo máximo.
  }
}

function ensureListeners(): void {
  if (listening || typeof window === 'undefined') return;
  if (typeof window.addEventListener !== 'function') return;
  listening = true;
  window.addEventListener('afterprint', onAfterPrint);
  window.addEventListener('beforeprint', onBeforePrint);
  window.addEventListener('blur', onBlur);
  window.addEventListener('focus', onFocus);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('shell-lock-changed', onLockEvent);
  window.addEventListener('wa-presentation-change', onPresentationEvent);
  setupPrintMedia();
  try {
    onAccountChange((change) => {
      if (change.type === 'reset') cleanup();
    });
  } catch {
    // Sin puente de cuenta la limpieza sigue por bloqueo y plazo máximo.
  }
}

ensureListeners();

function resolveChatName(chatJid: string | null): string {
  if (!chatJid) return 'Chat';
  try {
    // El nombre sale del chat de la selección, aunque el panel activo sea otro.
    const lookup = (conversationBus as typeof conversationBus & {
      selectionForChat?: (jid: string) => { jid: string; name: string } | null;
    }).selectionForChat?.(chatJid) ?? conversationBus.currentConversation();
    if (lookup && lookup.jid === chatJid && lookup.name.trim()) return lookup.name.trim();
  } catch {
    // Sin conversación abierta se usa un nombre genérico.
  }
  return 'Chat';
}

/** Ejecuta como máximo `limit` tareas a la vez. */
async function mapLimit<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  let next = 0;
  const workers = Array.from(
    { length: Math.min(Math.max(1, Math.floor(limit)), items.length) },
    async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        await worker(items[index]!);
      }
    },
  );
  await Promise.all(workers);
}

/** Resuelve fotos: primero la caché local (solo lectura) y si no, la miniatura. */
async function loadPhotos(
  messages: readonly Message[],
  native: boolean,
): Promise<Map<string, ExportPhotoInput>> {
  const photos = new Map<string, ExportPhotoInput>();
  const images = messages.filter(
    (message) => message.kind === 'image' && message.media && !message.view_once,
  );
  await mapLimit(images, EXPORT_PHOTO_CONCURRENCY, async (message) => {
    try {
      const local = native
        ? await exportPhotoCached(message.chat_jid, message.id, message.media?.mime ?? '')
        : null;
      if (local && typeof local.url === 'string' && local.url) {
        const prepared = await prepareLocalPhoto(local);
        if (prepared.status !== 'load-failed') {
          photos.set(message.id, { url: prepared.url, source: 'local' });
          return;
        }
        // Archivo local borrado o ilegible: se cae a la miniatura incrustada.
      }
    } catch {
      // Sin caché local disponible se intenta la miniatura incrustada.
    }
    if (!message.media?.has_thumb) return;
    try {
      const thumb = await loadThumbnail(native, message);
      if (typeof thumb === 'string' && thumb) photos.set(message.id, { url: thumb, source: 'thumb' });
    } catch {
      // Sin foto queda la línea con su nombre.
    }
  });
  return photos;
}

/** Decodifica las fotos de pocas en pocas para no llenar la memoria con 100. */
async function decodePhotos(photos: ReadonlyMap<string, ExportPhotoInput>): Promise<void> {
  const urls = [...new Set([...photos.values()].map((photo) => photo.url))];
  await mapLimit(urls, EXPORT_PHOTO_CONCURRENCY, async (url) => {
    try {
      await predecodeImage(url);
    } catch {
      // Si una foto no decodifica se intenta imprimir igualmente.
    }
  });
}

function afterPaint(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
      return;
    }
    setTimeout(resolve, 0);
  });
}

async function printPage(native: boolean): Promise<void> {
  if (native) {
    await exportPdfPrint();
    return;
  }
  if (typeof window === 'undefined' || typeof window.print !== 'function') {
    throw new Error('print unavailable');
  }
  window.print();
}

/**
 * Prepara e imprime los mensajes seleccionados en orden. No cambia la
 * selección; si el diálogo se cancela o falla, la selección sigue igual.
 */
export async function startExportPdf(now: Date = new Date()): Promise<void> {
  ensureListeners();
  if (phase === 'preparing') return;
  if (phase === 'printing' && Date.now() - printStartedAt < EXPORT_FINISH_DELAYS.restartGuard) return;
  notice = null;
  const initial = dataset();
  const blocked = exportBlockedReason(
    presentationSnapshot().active || initial.presentation === 'on',
    initial.locked === 'true',
  );
  if (blocked) {
    showNotice(blocked);
    return;
  }
  // Los mensajes para ver una sola vez nunca se exportan.
  const messages = [...messageSelection.items.values()].filter((message) => !message.view_once);
  if (messages.length === 0) {
    showNotice(EXPORT_EMPTY_MESSAGE);
    return;
  }
  const chatName = resolveChatName(messageSelection.chat);
  const token = ++running;
  clearTimers();
  printMediaSeen = false;
  phase = 'preparing';
  current = null;
  try {
    const native = isTauriRuntime();
    const photos = await loadPhotos(messages, native);
    if (token !== running) return;
    const doc = buildExportDocument(messages, { chatName, now, photos });
    if (doc.count === 0) {
      cleanup();
      showNotice(EXPORT_EMPTY_MESSAGE);
      return;
    }
    await decodePhotos(photos);
    if (token !== running) return;
    const recheck = dataset();
    const blockedNow = exportBlockedReason(
      presentationSnapshot().active || recheck.presentation === 'on',
      recheck.locked === 'true',
    );
    if (blockedNow) {
      cleanup();
      showNotice(blockedNow);
      return;
    }
    current = doc;
    await tick();
    await afterPaint();
    if (token !== running) return;
    phase = 'printing';
    printStartedAt = Date.now();
    maxTimer = setTimeout(() => {
      if (token === running) cleanup();
    }, EXPORT_FINISH_DELAYS.maxOpen);
    await printPage(native);
  } catch {
    if (token !== running) return;
    const failed = dataset();
    const reason = exportBlockedReason(
      presentationSnapshot().active || failed.presentation === 'on',
      failed.locked === 'true',
    );
    cleanup();
    showNotice(reason ?? EXPORT_UNAVAILABLE_MESSAGE);
  }
}
