import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  HISTORY_BANNER_TEXT,
  HISTORY_RELINK_CONFIRM_TEXT,
  applySyncProgressEvent,
} from '../../src/scripts/history-notice';
import {
  OLDER_TEXT,
  canAskPhoneOlder,
  canRetryOlder,
  mergeOlderMessages,
  outcomeFromResult,
  phaseFromStatus,
  shouldShowOlderNotice,
} from '../../src/scripts/conversation-older';
import { readDemoHistory } from '../../src/scripts/demo-history';
import type { Message } from '../../src/types/wa';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function msg(id: string, timestamp: number): Message {
  return {
    id, timestamp, chat_jid: 'chat@s.whatsapp.net', sender_jid: 'peer@s.whatsapp.net',
    sender_name: 'Peer', from_me: false, kind: 'text', text: id, caption: null,
    media: null, quoted: null, reactions: [], status: null, edited: false, starred: false,
  };
}

describe('estados de mensajes anteriores al teléfono', () => {
  test('textos exactos y mapeo de estados', () => {
    expect(OLDER_TEXT.requesting).toBe('Pidiendo mensajes anteriores al teléfono…');
    expect(OLDER_TEXT.done).toBe('No hay más mensajes en el teléfono');
    expect(OLDER_TEXT.timeout).toBe('El teléfono no respondió');
    expect(OLDER_TEXT.offline).toBe('Sin conexión');
    expect(OLDER_TEXT.no_anchor).toBe('Vuelve a vincular para traer sus mensajes');
    expect(phaseFromStatus('ok')).toBe('idle');
    expect(phaseFromStatus('empty')).toBe('done');
    expect(phaseFromStatus('timeout')).toBe('timeout');
    expect(phaseFromStatus('offline')).toBe('offline');
    expect(phaseFromStatus('no_anchor')).toBe('no_anchor');
    expect(phaseFromStatus('busy')).toBe('timeout');
  });

  test('resultado ok devuelve página y vacío no', () => {
    const ok = outcomeFromResult({ status: 'ok', messages: [msg('old', 10)], next_before: 'cur' });
    expect(ok.phase).toBe('idle');
    expect(ok.messages).toHaveLength(1);
    expect(ok.nextBefore).toBe('cur');
    const empty = outcomeFromResult({ status: 'empty', messages: [], next_before: null });
    expect(empty.phase).toBe('done');
    expect(empty.messages).toEqual([]);
  });

  test('al subir solo se pide más si queda local o no se pidió aún; Reintentar en error', () => {
    expect(canAskPhoneOlder('idle', false)).toBe(true);
    expect(canAskPhoneOlder('done', false)).toBe(false);
    expect(canAskPhoneOlder('requesting', false)).toBe(false);
    expect(canAskPhoneOlder('timeout', true)).toBe(true);
    expect(shouldShowOlderNotice('requesting')).toBe(true);
    expect(shouldShowOlderNotice('done')).toBe(true);
    expect(shouldShowOlderNotice('timeout')).toBe(true);
    expect(shouldShowOlderNotice('offline')).toBe(true);
    expect(shouldShowOlderNotice('no_anchor')).toBe(true);
    expect(shouldShowOlderNotice('idle')).toBe(false);
    expect(canRetryOlder('timeout')).toBe(true);
    expect(canRetryOlder('offline')).toBe(true);
    expect(canRetryOlder('done')).toBe(false);
    expect(canRetryOlder('requesting')).toBe(false);
  });

  test('fusiona sin duplicar ni saltos de orden', () => {
    const older = [msg('a', 10), msg('b', 20)];
    const current = [msg('b', 20), msg('c', 30)];
    expect(mergeOlderMessages(older, current).map((m) => m.id)).toEqual(['a', 'b', 'c']);
  });

  test('la lista muestra los estados en la parte alta y el vacío sin ancla', () => {
    const list = read('src/components/whatsapp/conversation/MessageList.svelte');
    expect(list).toContain('OLDER_TEXT');
    expect(list).toContain('onretryolder');
    expect(list).toContain('shouldShowOlderNotice');
    expect(list).toContain("olderPhase === 'no_anchor' ? OLDER_TEXT.no_anchor : 'Aún no hay mensajes'");
    expect(list).toContain('pointer-events-none absolute inset-x-0 top-1');
    expect(list).toContain('resolveAnchoredScrollTop');
    const controller = read('src/scripts/conversation-controller.svelte.ts');
    expect(controller).toContain('runLoadOlder');
    expect(controller).toContain('mergeOlderMessages');
    expect(controller).toContain('retryOlder');
    expect(controller).not.toContain('function mergeMessages');
  });
});

describe('avance del historial inicial', () => {
  test('no retrocede, conserva chats y acepta fase stalled/complete', () => {
    let state = { percent: null as number | null, phase: null as 'syncing' | 'stalled' | 'complete' | null, chats: 0, stalledDismissed: false };
    state = applySyncProgressEvent(state, { phase: 'syncing', percent: 40, chats: 2 });
    expect(state).toEqual({ percent: 40, phase: 'syncing', chats: 2, stalledDismissed: false });
    state = applySyncProgressEvent(state, { phase: 'syncing', percent: 25, chats: 3 });
    expect(state.percent).toBe(40);
    expect(state.chats).toBe(3);
    state = applySyncProgressEvent(state, { phase: 'stalled', percent: 40, chats: 3 });
    expect(state.phase).toBe('stalled');
    state = { ...state, stalledDismissed: true };
    state = applySyncProgressEvent(state, { phase: 'syncing', percent: 45, chats: 4 });
    expect(state.phase).toBe('syncing');
    expect(state.stalledDismissed).toBe(false);
    expect(state.percent).toBe(45);
    expect(state.chats).toBe(4);
    state = applySyncProgressEvent(state, { phase: 'complete', percent: 100, chats: 4 });
    expect(state.phase).toBe('complete');
    expect(state.percent).toBe(100);
  });

  test('SyncBanner y almacén muestran avance, estancado y opción de seguir', () => {
    const banner = read('src/components/whatsapp/SyncBanner.svelte');
    expect(banner.match(/Trayendo tus chats anteriores…/g)).toHaveLength(1);
    expect(banner).toContain('{chatLabel} · Abre WhatsApp en el teléfono y déjalo en pantalla hasta terminar');
    const syncing = banner.split("{:else if visible && phase !== 'stalled'}")[1] ?? '';
    expect(syncing.match(/\{shown\}%<\/span>/g)).toHaveLength(1);
    expect(syncing).not.toContain('{shown} %');
    expect(syncing).toContain('font-title text-title-md');
    expect(syncing).toContain('font-body text-body-sm');
    expect(banner).toContain('El teléfono dejó de enviar chats');
    expect(banner).toContain('>Seguir</button>');
    expect(banner).toContain('aria-valuenow={shown}');
    const store = read('src/scripts/chats-store.svelte.ts');
    expect(store).toContain('syncStalled');
    expect(store).toContain('dismissSyncStall');
    expect(store).toContain('applySyncProgressEvent');
  });

  test('demo permite ver avance, estancado, aviso y estados superiores', () => {
    expect(readDemoHistory('')).toEqual({ sync: 'syncing', notice: false, older: null });
    expect(readDemoHistory('?demo=stalled')).toEqual({ sync: 'stalled', notice: false, older: null });
    expect(readDemoHistory('?demo=notice')).toEqual({ sync: null, notice: true, older: null });
    expect(readDemoHistory('?demoOlder=timeout')).toEqual({ sync: null, notice: false, older: 'timeout' });
    expect(readDemoHistory('?demoOlder=no_anchor')).toEqual({ sync: null, notice: false, older: 'no_anchor' });
  });
});

describe('aviso de volver a vincular', () => {
  test('explica qué se borra y pide confirmación antes de cerrar sesión', () => {
    expect(HISTORY_RELINK_CONFIRM_TEXT).toBe(
      'Se cierra la sesión en este equipo y se vuelve a pedir el QR. En el teléfono no se borra nada.',
    );
    expect(HISTORY_BANNER_TEXT).toContain('Faltan chats anteriores');
    const banner = read('src/components/whatsapp/HistoryBanner.svelte');
    expect(banner).toContain('HISTORY_RELINK_CONFIRM_TEXT');
    expect(banner).toContain('¿Volver a vincular?');
    expect(banner).toContain('confirming');
    expect(banner).toContain('Cerrar sesión y pedir QR');
    expect(banner).toContain('Cancelar');
  });
});

describe('eventos históricos no se tratan como mensajes en vivo', () => {
  test('conversation-events descarta live false', () => {
    const events = read('src/scripts/conversation-events.ts');
    expect(events).toContain("payload?.live === false");
    const sync = read('src-tauri/src/services/wa_bridge_state.rs');
    expect(sync).toContain('"sync_progress" => Some(("wa://sync-progress", data))');
  });
});
