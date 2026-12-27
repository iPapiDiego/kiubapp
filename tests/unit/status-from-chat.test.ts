import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WaStatusGroup } from '../../src/types/wa';
import {
  advanceStatusPosition,
  resolveStatusSelection,
} from '../../src/scripts/status-logic';
import {
  statusEnterKeyframes,
  statusEnterOptions,
  playStatusEnter,
} from '../../src/scripts/status-transition';
import {
  clearStatusChatOrigin,
  currentStatusChatOrigin,
  leaveStatusForChat,
  openStatusFromChat,
} from '../../src/scripts/status-open';

const read = (path: string): string => readFileSync(join(import.meta.dir, '../..', path), 'utf8');
const groups: WaStatusGroup[] = [
  { jid: 'a', name: 'Ana', items: [
    { id: 'a1', kind: 'text', text: '1', background: '#006033', timestamp: 10, viewed: false },
    { id: 'a2', kind: 'text', text: '2', background: '#006033', timestamp: 11, viewed: false },
  ] },
  { jid: 'b', name: 'Beto', items: [
    { id: 'b1', kind: 'text', text: '1', background: '#006033', timestamp: 12, viewed: false },
  ] },
];

describe('abrir desde un chat: selección y avance', () => {
  test('espera a que carguen los datos y no cambia a otra persona', () => {
    expect(resolveStatusSelection(null, [], false, 'a')).toBe('a');
    expect(resolveStatusSelection(null, ['b'], true, 'a')).toBe('a');
    expect(resolveStatusSelection('b', ['a', 'b'], false, 'a')).toBe('a');
    // Sin petición desde un chat se conserva el comportamiento de siempre.
    expect(resolveStatusSelection(null, ['a', 'b'], false)).toBeNull();
    expect(resolveStatusSelection(null, ['a', 'b'], true)).toBe('a');
    expect(resolveStatusSelection('b', ['a', 'b'], false)).toBe('b');
  });

  test('con single no cruza a otra persona y avisa del final de esa persona', () => {
    expect(advanceStatusPosition(groups, 'a', 0, 1, true)).toEqual({ jid: 'a', index: 1, ended: false });
    expect(advanceStatusPosition(groups, 'a', 1, 1, true)).toEqual({ jid: 'a', index: 1, ended: true });
    expect(advanceStatusPosition(groups, 'a', 0, -1, true)).toBeNull();
    expect(advanceStatusPosition(groups, 'b', 0, -1, true)).toBeNull();
    // Sin single se comporta como hoy, recorriendo todos los grupos.
    expect(advanceStatusPosition(groups, 'a', 1, 1)).toEqual({ jid: 'b', index: 0, ended: false });
    expect(advanceStatusPosition(groups, 'a', 0, -1)).toEqual({ jid: 'b', index: 0, ended: false });
  });
});

describe('transición corta desde la foto', () => {
  test('solo anima transform y opacity, con duración corta', () => {
    const frames = statusEnterKeyframes(
      { left: 10, top: 20, width: 44, height: 44 },
      { left: 0, top: 0, width: 1000, height: 800 },
    );
    expect(frames).not.toBeNull();
    expect(frames).toHaveLength(2);
    for (const frame of frames!) {
      expect(Object.keys(frame).sort()).toEqual(['opacity', 'transform']);
    }
    expect(frames![0]!.transform).toContain('scale(0.044, 0.055)');
    expect(frames![0]!.transform).toContain('translate(-468px, -358px)');
    expect(frames![1]!.transform).toBe('translate(0px, 0px) scale(1, 1)');
    expect(frames![1]!.opacity).toBe(1);
    expect(statusEnterKeyframes({ left: 0, top: 0, width: 0, height: 0 }, {
      left: 0, top: 0, width: 0, height: 0,
    })).toBeNull();
  });

  test('con reducir movimiento no se anima nada', () => {
    expect(statusEnterOptions(true)).toBeNull();
    expect(statusEnterOptions(false)?.duration).toBeLessThanOrEqual(300);
    const node = {
      animate(): Animation { throw new Error('no debe animar'); },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    } as unknown as HTMLElement;
    expect(playStatusEnter(node, { left: 0, top: 0, width: 44, height: 44 }, true)).toBeNull();
    expect(playStatusEnter(node, null, false)).toBeNull();
  });

  test('el visor usa la transición y muestra «Volver al chat»', () => {
    const viewer = read('src/components/whatsapp/status/StatusViewer.svelte');
    const back = read('src/components/whatsapp/status/StatusBackButton.svelte');
    expect(viewer.split('\n').length).toBeLessThanOrEqual(500);
    expect(viewer).toContain('playStatusEnter');
    expect(viewer).toContain('enterFrom');
    expect(viewer).toContain('StatusBackButton');
    expect(back).toContain('Volver al chat');
  });
});

describe('ida y vuelta al mismo chat', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalDocument = (globalThis as { document?: unknown }).document;
  const bus = new EventTarget();

  afterEach(() => {
    (globalThis as { window?: unknown }).window = originalWindow;
    (globalThis as { document?: unknown }).document = originalDocument;
  });

  test('abre el estado con su persona, ignora la primera entrada y vuelve al chat', () => {
    const seen: { type: string; detail: any }[] = [];
    bus.addEventListener('shell-navigate', (event) => {
      seen.push({ type: 'navigate', detail: (event as CustomEvent).detail });
    });
    const fakeDocument = {
      querySelector: () => null,
    };
    (globalThis as any).window = bus;
    (globalThis as any).document = fakeDocument;
    const origin = { left: 1, top: 2, width: 44, height: 44 };
    openStatusFromChat('a', origin, 'communities');
    expect(currentStatusChatOrigin()?.jid).toBe('a');
    expect(currentStatusChatOrigin()?.origin).toEqual(origin);
    expect(currentStatusChatOrigin()?.returnSection).toBe('communities');
    expect(seen.at(-1)).toEqual({ type: 'navigate', detail: { section: 'status', keepPanel: false } });

    // La primera entrada a Estados tras el clic mantiene la persona de origen.
    bus.dispatchEvent(new CustomEvent('shell-view-changed', {
      detail: { section: 'status', panel: 'whatsapp' },
    }));
    expect(currentStatusChatOrigin()?.jid).toBe('a');

    // Una entrada normal a Estados desde la barra lateral se comporta como siempre.
    bus.dispatchEvent(new CustomEvent('shell-view-changed', {
      detail: { section: 'status', panel: 'whatsapp' },
    }));
    expect(currentStatusChatOrigin()).toBeNull();

    openStatusFromChat('a', origin, 'communities');
    leaveStatusForChat();
    expect(currentStatusChatOrigin()).toBeNull();
    expect(seen.at(-1)).toEqual({
      type: 'navigate', detail: { section: 'communities', keepPanel: true },
    });
  });

  test('salir de Estados o pulsar la barra limpia el origen', () => {
    (globalThis as any).window = bus;
    (globalThis as any).document = { querySelector: () => null };
    openStatusFromChat('b', null);
    expect(currentStatusChatOrigin()?.returnSection).toBe('chats');
    clearStatusChatOrigin();
    expect(currentStatusChatOrigin()).toBeNull();
    openStatusFromChat('b', null);
    bus.dispatchEvent(new CustomEvent('shell-view-changed', {
      detail: { section: 'chats', panel: 'whatsapp' },
    }));
    expect(currentStatusChatOrigin()).toBeNull();
  });

  test('StatusView espera los datos, no reproduce oculta, marca visto solo lo mostrado y vuelve', () => {
    const view = read('src/components/whatsapp/status/StatusView.svelte');
    expect(view.split('\n').length).toBeLessThanOrEqual(500);
    expect(view).toContain('resolveStatusSelection(');
    expect(view).toContain('chatOrigin?.jid ?? null');
    expect(view).toContain('autoplayPending');
    expect(view).toContain('viewerActive');
    expect(view).toContain('statusShouldMarkSeen(gate, contentPhase, paused)');
    expect(view).toContain('statusPresence.markViewed');
    expect(view).toContain("event.key === 'Escape' && chatOrigin");
    expect(view).toContain('leaveStatusForChat()');
    expect(view).toContain('chatOrigin !== null');
    expect(view).toContain('StatusBackButton');
    expect(view).toContain('Este estado ya no está disponible');
  });

  test('el shell conserva el panel de chats al volver del estado', () => {
    const shell = read('src/scripts/shell.ts');
    expect(shell).toContain('async function navigate(section: string, keepPanel = false)');
    expect(shell).toContain("else if (targetSection === 'chats' && !keepPanel) setChatPanelView('list')");
    expect(shell).toContain('detail.keepPanel === true');
  });
});