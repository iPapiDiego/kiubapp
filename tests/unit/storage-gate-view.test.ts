import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import {
  STORAGE_ACTION_WAIT_MS,
  STORAGE_AUTO_RETRY_DELAY_MS,
  STORAGE_CODES,
  STORAGE_GATE_COPY,
  STORAGE_MIGRATING_COPY,
  STORAGE_START_OVER_LABEL,
  STORAGE_STILL_BLOCKED,
  canStartOver,
  isAutoRetryState,
  isCancelledError,
  normalizeStorageCode,
  normalizeStorageState,
  storageGateView,
  type StorageGateView,
} from '../../src/scripts/storage-gate';
import type { WaStorageCode } from '../../src/types/wa-storage';

Bun.plugin({
  name: 'svelte-ssr-storage-gate',
  setup(build) {
    build.onLoad({ filter: /StorageGate(Card|Backup)\.svelte$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const compiled = compile(source, { filename: path, generate: 'server' });
      return { contents: compiled.js.code, loader: 'js' };
    });
  },
});

const StorageGateCard = (await import('../../src/components/whatsapp/StorageGateCard.svelte'))
  .default;
const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const UNLOCKED = { locked: false, lockKeyringAlert: false, retrying: false };
const RECOVERY_CODES: WaStorageCode[] = ['key_missing', 'key', 'key_invalid'];

function tagFor(html: string, id: string): string {
  const match = html.match(new RegExp(`<[^>]+id="${id}"[^>]*>`));
  if (!match) throw new Error(`No se encontró el elemento #${id}`);
  return match[0];
}

function buttonFor(html: string, id: string): string {
  const marker = html.indexOf(`id="${id}"`);
  if (marker < 0) throw new Error(`No se encontró el botón #${id}`);
  const open = html.lastIndexOf('<button', marker);
  const close = html.indexOf('</button>', marker);
  return html.slice(open, close + '</button>'.length);
}

function cardHtml(view: StorageGateView, message = ''): string {
  return render(StorageGateCard, {
    props: { view, message, onretry: () => {}, onstartover: () => {} },
  }).body;
}

describe('textos y vista de la pantalla de almacenamiento', () => {
  test('todos los códigos tienen título, explicación y qué hacer en lenguaje sencillo', () => {
    for (const code of STORAGE_CODES) {
      const copy = STORAGE_GATE_COPY[code];
      expect(copy.title.trim().length).toBeGreaterThan(0);
      expect(copy.explanation.trim().length).toBeGreaterThan(0);
      expect(copy.action.trim().length).toBeGreaterThan(0);
      const all = [copy.title, copy.explanation, copy.action, copy.recovery ?? ''].join(' ');
      expect(all).not.toMatch(/[/\\]/);
      expect(all).not.toMatch(/\.db\b|sqlite|stack|Error|undefined|null/i);
      expect(all).not.toContain('0%');
    }
    expect(STORAGE_MIGRATING_COPY.title).toBe('Protegiendo tus chats…');
    expect(STORAGE_MIGRATING_COPY.explanation).toContain('una sola vez');
    expect(STORAGE_MIGRATING_COPY.explanation).toContain('minutos');
    expect(STORAGE_MIGRATING_COPY.explanation).toContain('No cierres la aplicación');
    expect(STORAGE_MIGRATING_COPY.explanation).not.toContain('%');
    expect(STORAGE_GATE_COPY.keyring_unavailable.action).toContain('gnome-keyring o KWallet');
    expect(STORAGE_GATE_COPY.no_space.action).toContain('chats originales siguen intactos');
    expect(STORAGE_GATE_COPY.conflict.explanation).toContain('dos copias');
    expect(STORAGE_GATE_COPY.conflict.explanation).toContain('no toca ninguna');
    expect(STORAGE_GATE_COPY.key_missing.explanation).toContain('No se ha borrado nada');
    expect(STORAGE_GATE_COPY.key_missing.action).toContain('Vincular de nuevo');
    expect(STORAGE_STILL_BLOCKED).toBe('Sigue sin poder abrirse.');
    expect(STORAGE_AUTO_RETRY_DELAY_MS).toBe(3000);
    expect(STORAGE_ACTION_WAIT_MS).toBe(20_000);
    for (const code of RECOVERY_CODES) {
      const copy = STORAGE_GATE_COPY[code];
      expect(copy.recovery).toContain('no borra nada');
      expect(copy.recovery).toContain('chats apartados no se podrán leer');
      expect(copy.recovery).toContain('clave del llavero');
      expect(copy.recovery).toContain('código QR');
    }
  });

  test('normaliza estados y códigos desconocidos sin mostrar texto arbitrario', () => {
    expect(normalizeStorageState(null)).toEqual({ phase: 'starting' });
    expect(normalizeStorageState({ phase: 'raro' })).toEqual({ phase: 'starting' });
    expect(normalizeStorageState({ phase: 'ready', code: 'x' })).toEqual({ phase: 'ready' });
    expect(normalizeStorageState({ phase: 'migrating' })).toEqual({ phase: 'migrating' });
    expect(normalizeStorageState({ phase: 'key_error', code: 'key_invalid' })).toEqual({
      phase: 'key_error',
      code: 'key_invalid',
    });
    expect(normalizeStorageState({ phase: 'error', code: '<script>' })).toEqual({
      phase: 'error',
      code: 'other',
    });
    expect(normalizeStorageState({ phase: 'error' })).toEqual({ phase: 'error', code: 'other' });
    expect(normalizeStorageCode('key')).toBe('key');
    expect(normalizeStorageCode('inventado')).toBe('other');
    expect(canStartOver('key')).toBe(true);
    expect(canStartOver('key_missing')).toBe(true);
    expect(canStartOver('key_invalid')).toBe(true);
    expect(canStartOver('no_space')).toBe(false);
    expect(canStartOver(undefined)).toBe(false);
    expect(isAutoRetryState({ phase: 'error', code: 'busy' })).toBe(true);
    expect(isAutoRetryState({ phase: 'error', code: 'other' })).toBe(true);
    expect(isAutoRetryState({ phase: 'error', code: 'no_space' })).toBe(false);
    expect(isAutoRetryState({ phase: 'migrating' })).toBe(false);
    expect(isCancelledError('cancelled')).toBe(true);
    expect(isCancelledError('cancelled by user')).toBe(true);
    expect(isCancelledError(new Error('cancelled'))).toBe(true);
    expect(isCancelledError({ code: 'cancelled' })).toBe(true);
    expect(isCancelledError('otro error')).toBe(false);
    expect(isCancelledError({ code: 'other' })).toBe(false);
    expect(isCancelledError(null)).toBe(false);
  });

  test('oculta en starting y ready, muestra migración y errores solo desbloqueado', () => {
    for (const phase of ['starting', 'ready'] as const) {
      const view = storageGateView({ phase }, UNLOCKED);
      expect(view.visible).toBe(false);
      expect(view.kind).toBe('hidden');
      expect(view.role).toBeNull();
    }
    const migrating = storageGateView({ phase: 'migrating' }, UNLOCKED);
    expect(migrating).toMatchObject({
      visible: true,
      kind: 'migrating',
      role: 'status',
      title: 'Protegiendo tus chats…',
      retrying: false,
      canStartOver: false,
    });
    const error = storageGateView({ phase: 'error', code: 'no_space' }, UNLOCKED);
    expect(error).toMatchObject({
      visible: true,
      kind: 'error',
      role: 'alert',
      code: 'no_space',
      retryLabel: 'Reintentar',
      retrying: false,
      canStartOver: false,
    });
    for (const code of ['busy', 'other'] as const) {
      expect(storageGateView({ phase: 'error', code }, UNLOCKED).visible).toBe(false);
      expect(storageGateView({ phase: 'error', code }, { ...UNLOCKED, autoRetryElapsed: true }))
        .toMatchObject({ visible: true, kind: 'error', code, role: 'alert' });
    }
    expect(storageGateView({ phase: 'error', code: 'no_space' }, { ...UNLOCKED, retrying: true }))
      .toMatchObject({ retryLabel: 'Reintentando…', retrying: true });
    expect(storageGateView({ phase: 'error', code: 'key_missing' }, { ...UNLOCKED, startingOver: true }))
      .toMatchObject({
        canStartOver: true,
        startOverLabel: STORAGE_START_OVER_LABEL,
        startingOver: true,
        retrying: false,
      });
    expect(storageGateView({ phase: 'error', code: 'no_space' }, { locked: true, lockKeyringAlert: false, retrying: false }).visible).toBe(false);
    expect(storageGateView({ phase: 'migrating' }, { locked: false, lockKeyringAlert: true, retrying: false }).visible).toBe(false);
  });
});

describe('StorageGateCard.svelte compilado: marcado y accesibilidad por estado', () => {
  test('normal: todo oculto, sin parpadeo', () => {
    const hidden = storageGateView({ phase: 'starting' }, UNLOCKED);
    const html = cardHtml(hidden);
    expect(tagFor(html, 'storage-gate')).toContain(' hidden');
    expect(tagFor(html, 'storage-gate-migrating')).toContain(' hidden');
    expect(tagFor(html, 'storage-gate-error')).toContain(' hidden');
  });

  test('migrando: role status, texto corto, sin porcentaje ni botón visible', () => {
    const view = storageGateView({ phase: 'migrating' }, UNLOCKED);
    const html = cardHtml(view);
    expect(tagFor(html, 'storage-gate')).not.toContain(' hidden');
    const panel = tagFor(html, 'storage-gate-migrating');
    expect(panel).toContain('role="status"');
    expect(panel).toContain('aria-live="polite"');
    expect(panel).not.toContain(' hidden');
    expect(tagFor(html, 'storage-gate-error')).toContain(' hidden');
    expect(html).toContain('Protegiendo tus chats…');
    expect(html).toContain(STORAGE_MIGRATING_COPY.explanation);
    expect(html).not.toMatch(/\d+\s*%/);
    expect(html).toContain('motion-safe:animate-spin');
    let migratingPanel = html.slice(html.indexOf('id="storage-gate-migrating"'));
    migratingPanel = migratingPanel.slice(0, migratingPanel.indexOf('id="storage-gate-error"'));
    expect(migratingPanel).toContain('role="status"');
    expect(migratingPanel).toContain(STORAGE_MIGRATING_COPY.title);
    expect(migratingPanel).not.toContain('Reintentar');
  });

  test('cada código: role alert, textos propios, código corto y Reintentar', () => {
    for (const code of STORAGE_CODES) {
      for (const phase of ['error', 'key_error'] as const) {
        const view = storageGateView(
          { phase, code },
          { ...UNLOCKED, autoRetryElapsed: true },
        );
        const html = cardHtml(view);
        expect(tagFor(html, 'storage-gate')).not.toContain(' hidden');
        expect(tagFor(html, 'storage-gate-migrating')).toContain(' hidden');
        const panel = tagFor(html, 'storage-gate-error');
        expect(panel).toContain('role="alert"');
        expect(panel).toContain('aria-live="assertive"');
        expect(panel).not.toContain(' hidden');
        const copy = STORAGE_GATE_COPY[code];
        expect(html).toContain(copy.title);
        expect(html).toContain(copy.explanation);
        expect(html).toContain(copy.action);
        expect(html).toContain('Código:');
        expect(html).toContain(`>${code}<`);
        expect(buttonFor(html, 'storage-gate-retry')).toContain('>Reintentar</button>');
        expect(tagFor(html, 'storage-gate-retry')).not.toContain(' disabled=""');
        expect(html).not.toMatch(/>\s*Borrar/);
        if (RECOVERY_CODES.includes(code)) {
          const startOver = tagFor(html, 'storage-gate-start-over');
          expect(startOver).not.toContain(' hidden');
          expect(buttonFor(html, 'storage-gate-start-over')).toContain('Vincular de nuevo');
          expect(view.recovery).toBeTruthy();
          expect(html).toContain(copy.recovery!);
        } else {
          expect(html).not.toContain('id="storage-gate-start-over"');
          expect(html).not.toContain('Vincular de nuevo');
          expect(html).not.toContain('id="storage-gate-recovery"');
          expect(view.recovery).toBeUndefined();
        }
      }
    }
  });

  test('reintentando y vinculando: botones deshabilitados y anuncio de espera', () => {
    const retrying = storageGateView(
      { phase: 'error', code: 'busy' },
      { ...UNLOCKED, retrying: true, autoRetryElapsed: true },
    );
    const htmlRetry = cardHtml(retrying);
    const retryButton = tagFor(htmlRetry, 'storage-gate-retry');
    expect(retryButton).toContain('disabled');
    expect(retryButton).toContain('aria-busy="true"');
    expect(htmlRetry).toContain('Reintentando…');
    expect(htmlRetry).not.toContain('id="storage-gate-start-over"');
    expect(htmlRetry).not.toContain('Vincular de nuevo');

    const starting = storageGateView(
      { phase: 'key_error', code: 'key_missing' },
      { ...UNLOCKED, startingOver: true },
    );
    const htmlStart = cardHtml(starting);
    const retryDisabled = tagFor(htmlStart, 'storage-gate-retry');
    const startButton = tagFor(htmlStart, 'storage-gate-start-over');
    expect(retryDisabled).toContain('disabled');
    expect(startButton).toContain('disabled');
    expect(startButton).toContain('aria-busy="true"');
    expect(htmlStart).toContain('Vincular de nuevo');
    expect(htmlStart).not.toContain('Reintentando…');
  });

  test('fuente: montaje en el Shell, sin borrado, foco visible y reducir movimiento', () => {
    const index = read('src/pages/index.astro');
    expect(index).toContain("import StorageGate from '../components/whatsapp/StorageGate.svelte';");
    expect(index).toContain('<StorageGate slot="overlay" client:only="svelte" />');
    expect(index.indexOf('<StorageGate')).toBeLessThan(index.indexOf('<LockScreen'));
    const card = read('src/components/whatsapp/StorageGateCard.svelte');
    expect(card).toContain('@media (prefers-reduced-motion: reduce)');
    expect(card).toContain('focus-visible:outline-2');
    expect(card).toContain('role="status"');
    expect(card).toContain('role="alert"');
    expect(card.match(/<button/g)).toHaveLength(2);
    const gate = read('src/components/whatsapp/StorageGate.svelte');
    expect(gate).toContain('addEventListener(\'shell-lock-changed\'');
    expect(gate).toContain('removeEventListener(\'shell-lock-changed\'');
    expect(gate).toContain('waStorageStatus()');
    expect(gate).toContain('onWaStorage(applyState)');
    expect(gate).toContain('waStorageRetry()');
    expect(gate).toContain('waStorageStartOver()');
    const wrapper = read('src/lib/tauri/wa-storage.ts');
    expect(wrapper).toContain("invoke('wa_storage_start_over')");
    for (const path of [
      'src/components/whatsapp/StorageGate.svelte',
      'src/components/whatsapp/StorageGateCard.svelte',
      'src/scripts/storage-gate.ts',
    ]) {
      expect(read(path).split('\n').length).toBeLessThan(500);
    }
  });
});

