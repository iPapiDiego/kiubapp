import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  initialStatusIndex,
  statusEscapeAction,
  statusTimerActive,
  type StatusTimerInput,
  type StatusViewerGate,
} from '../../src/scripts/status-logic';
import { handleStatusKey, type StatusKeyOptions } from '../../src/scripts/status-keys';
import { StatusReplyDrafts } from '../../src/scripts/status-reply-drafts';

const read = (path: string): string => readFileSync(join(import.meta.dir, '../..', path), 'utf8');

const gate = (overrides: Partial<StatusViewerGate> = {}): StatusViewerGate => ({
  sectionVisible: true,
  windowVisible: true,
  windowFocused: true,
  appLocked: false,
  ...overrides,
});

describe('vuelta 1 · primer estado sin ver al abrir desde un chat', () => {
  test('elige el primer estado no visto; si todos están vistos o no hay, el primero', () => {
    expect(initialStatusIndex([
      { viewed: true }, { viewed: true }, { viewed: false }, { viewed: false },
    ])).toBe(2);
    expect(initialStatusIndex([{ viewed: false }, { viewed: true }])).toBe(0);
    expect(initialStatusIndex([{ viewed: true }, { viewed: true }])).toBe(0);
    expect(initialStatusIndex([])).toBe(0);
  });

  test('StatusView lo calcula una sola vez por token de apertura y no al marcar visto o recargar', () => {
    const view = read('src/components/whatsapp/status/StatusView.svelte');
    expect(view).toContain('initialStatusIndex(group.items)');
    expect(view).toContain('if (initialIndexToken === origin.token) return;');
    expect(view).toContain('initialIndexToken = origin.token;');
    expect(view).toContain('group.jid !== origin.jid');
    expect(view.indexOf('if (initialIndexToken === origin.token) return;'))
      .toBeLessThan(view.indexOf('activeIndex = initialStatusIndex(group.items);'));
    expect(view.split('\n').length).toBeLessThanOrEqual(500);
  });
});

describe('vuelta 1 · Esc y respuesta a medio escribir', () => {
  const originalDocument = (globalThis as { document?: unknown }).document;
  afterEach(() => {
    (globalThis as { document?: unknown }).document = originalDocument;
  });

  test('Esc con chat de origen: foco en la respuesta solo suelta el foco; después vuelve', () => {
    expect(statusEscapeAction(true, true)).toBe('blur');
    expect(statusEscapeAction(true, false)).toBe('return');
    expect(statusEscapeAction(false, true)).toBe('ignore');
    expect(statusEscapeAction(false, false)).toBe('ignore');
  });

  test('handleStatusKey suelta el foco de la respuesta sin salir y el segundo Esc vuelve', () => {
    (globalThis as any).document = { getElementById: () => ({ hidden: false }) };
    let blurred = 0;
    let returned = 0;
    const base = {
      composerOpen: false,
      viewerActive: true,
      chatOrigin: true,
      onReturn: () => { returned += 1; },
      onAdvance: () => {},
      onTogglePause: () => {},
    };
    let prevented = 0;
    const replyInput = {
      tagName: 'INPUT',
      blur: () => { blurred += 1; },
    } as unknown as HTMLElement;
    const first = {
      key: 'Escape',
      target: replyInput,
      preventDefault: () => { prevented += 1; },
    } as unknown as KeyboardEvent;
    handleStatusKey({ ...base, event: first } satisfies StatusKeyOptions);
    expect(blurred).toBe(1);
    expect(returned).toBe(0);
    expect(prevented).toBe(1);
    const second = {
      key: 'Escape',
      target: { tagName: 'BODY' },
      preventDefault: () => { prevented += 1; },
    } as unknown as KeyboardEvent;
    handleStatusKey({ ...base, event: second } satisfies StatusKeyOptions);
    expect(returned).toBe(1);
    expect(prevented).toBe(2);
  });

  test('con texto en la respuesta el temporizador no avanza', () => {
    const base: StatusTimerInput = {
      gate: gate(),
      paused: false,
      phase: 'ready',
      composerOpen: false,
      item: { kind: 'image' },
      videoDriven: false,
      videoDurationMs: 0,
    };
    expect(statusTimerActive(base)).toBe(true);
    expect(statusTimerActive({ ...base, replyDraft: true })).toBe(false);
    expect(statusTimerActive({ ...base, replyDraft: false })).toBe(true);
  });

  test('los borradores se guardan por estado y no se descartan al volver', () => {
    const drafts = new StatusReplyDrafts();
    drafts.save('a:1', 'Hola, gracias');
    expect(drafts.get('a:1')).toBe('Hola, gracias');
    expect(drafts.get('a:2')).toBe('');
    drafts.save('a:1', '   ');
    expect(drafts.get('a:1')).toBe('');
    drafts.save('a:1', 'Otra cosa');
    drafts.delete('a:1');
    expect(drafts.get('a:1')).toBe('');
    drafts.save('a:1', 'x');
    drafts.clear();
    expect(drafts.get('a:1')).toBe('');
  });

  test('StatusView pausa el avance con borrador y conserva la respuesta al volver', () => {
    const view = read('src/components/whatsapp/status/StatusView.svelte');
    expect(view).toContain('replyDraft: replyText.trim() !== \'\'');
    expect(view).toContain('if (replyText.trim() !== \'\') return;');
    expect(view).toContain('if (!group || replyText.trim() !== \'\') return;');
    expect(view).toContain('replyDrafts.save(previous, replyText);');
    expect(view).toContain('replyText = replyDrafts.get(key);');
    expect(view).toContain('replyDrafts.save(currentSlideKey, replyText);');
    expect(view).toContain('handleStatusKey(options);');
  });
});

describe('vuelta 1 · fila como opción y foco al cerrar el menú', () => {
  test('el envoltorio es presentación y la opción sigue siendo role=option', () => {
    const row = read('src/components/whatsapp/ChatRow.svelte');
    expect(row).toContain('role="presentation"');
    expect(row).toContain('role="option"');
    expect(row).toContain('aria-selected={active}');
    expect(row).toContain('id={optionId}');
    const wrapper = row.indexOf('role="presentation"');
    const option = row.indexOf('role="option"');
    expect(wrapper).toBeGreaterThan(-1);
    expect(option).toBeGreaterThan(wrapper);
  });

  test('el menú con teclado devuelve el foco a la fila que lo abrió', () => {
    const menu = read('src/scripts/chat-menu.svelte.ts');
    const host = read('src/components/whatsapp/ChatMenuHost.svelte');
    expect(menu).toContain('returnFocus?: HTMLElement | null;');
    expect(menu).toContain("row.querySelector<HTMLElement>('[role=\"option\"]')");
    expect(menu).toContain('returnFocus: keyboard ? option : null,');
    expect(host).toContain('chatMenu.target?.returnFocus ?? null');
    expect(host).toContain('if (focusRow?.isConnected) focusRow.focus({ preventScroll: true });');
    expect(host).toContain("active.classList.contains('chat-row')");
    expect(host).toContain('onclose={closeMenu}');
  });
});