/** Vista de «Deshacer envío»: atajo, cuadro, textos, ajuste y cableado. */
import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { loadComposerModules, loadHarnessRuntime } from '../fixtures/composer-harness';

const read = (path: string): string => (existsSync(path) ? readFileSync(path, 'utf8') : '');
const path = '../../src/scripts/undo-send.ts';
const load = async () => await import(path) as {
  UNDO_SEND_STORAGE_KEY: string;
  UNDO_BUTTON_LABEL: string;
  parseUndoSend(value: string | null): number;
  undoSendLabel(seconds: number): string;
  isUndoShortcut(event: Record<string, unknown>, platform: 'macos' | 'linux'): boolean;
};
const key = (extra: Record<string, unknown> = {}) => {
  let prevented = false;
  const event = {
    key: 'z', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false,
    keyCode: 0, defaultPrevented: false, preventDefault: () => { prevented = true; }, ...extra,
  } as unknown as KeyboardEvent;
  return { event, prevented: () => prevented };
};

describe('contrato de undo-send', () => {
  test('D3: ajuste apagado, 5, 10 o 20 s; 5 por defecto', async () => {
    const api = await load();
    expect(api.UNDO_SEND_STORAGE_KEY).toBe('undo-send');
    expect([null, 'off', '5', '10', '20', '7', ''].map((value) => api.parseUndoSend(value)))
      .toEqual([5, 0, 5, 10, 20, 5, 5]);
  });

  test('D3: el selector muestra lo guardado y guarda lo elegido', async () => {
    const api = await load() as unknown as { setupUndoSendSetting(select: unknown): void };
    const saved = new Map([['undo-send', '10']]);
    const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (name: string) => saved.get(name) ?? null, setItem: (name: string, value: string) => { saved.set(name, value); },
    } });
    let change = (): void => {};
    const select = { value: '', addEventListener: (_type: string, listener: () => void) => { change = listener; } };
    api.setupUndoSendSetting(select);
    const shown = select.value;
    select.value = 'off';
    change();
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior);
    else delete (globalThis as Record<string, unknown>).localStorage;
    expect([shown, saved.get('undo-send')]).toEqual(['10', 'off']);
  });

  test('D1: textos', async () => {
    const api = await load();
    expect(api.undoSendLabel(3)).toBe('Enviando en 3 s');
    expect(api.UNDO_BUTTON_LABEL).toBe('Deshacer');
  });

  test('D2: Cmd+Z en macOS, Ctrl+Z en Linux, sin Mayús ni Alt', async () => {
    const api = await load();
    const base = { key: 'z', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(api.isUndoShortcut({ ...base, metaKey: true }, 'macos')).toBe(true);
    expect(api.isUndoShortcut({ ...base, ctrlKey: true }, 'linux')).toBe(true);
    expect(api.isUndoShortcut({ ...base, ctrlKey: true }, 'macos')).toBe(false);
    expect(api.isUndoShortcut({ ...base, metaKey: true }, 'linux')).toBe(false);
    expect(api.isUndoShortcut({ ...base, metaKey: true, shiftKey: true }, 'macos')).toBe(false);
    expect(api.isUndoShortcut({ ...base, ctrlKey: true, altKey: true }, 'linux')).toBe(false);
  });
});

describe('compositor', () => {
  async function input(text: string, handled: boolean) {
    const { input: module } = await loadComposerModules();
    const seen: KeyboardEvent[] = [];
    const composer = module.createComposerInput({
      getText: () => text, setText: () => {}, getArea: () => null, editing: () => false, onchange: () => {},
      mention: { onKeydown: () => false, handleKey: () => false, open: false, sync: () => {} },
      typing: { update: () => {}, stop: () => {} }, closeEmoji: () => {}, autosize: () => {}, submit: () => {},
      undo: (event: KeyboardEvent) => { seen.push(event); return handled; },
    });
    return { composer, seen };
  }

  test('D2: con el cuadro vacío, Cmd/Ctrl+Z deshace el envío', async () => {
    const { composer, seen } = await input('', true);
    for (const extra of [{}, { metaKey: false, ctrlKey: true }]) {
      const { event, prevented } = key(extra);
      composer.handleKey(event);
      expect(prevented()).toBe(true);
    }
    expect(seen).toHaveLength(2);
  });

  test('D2: con texto, con Mayús o sin nada que deshacer, se queda el deshacer del cuadro', async () => {
    const busy = await input('escribiendo', true);
    const first = key();
    busy.composer.handleKey(first.event);
    expect([busy.seen.length, first.prevented()]).toEqual([0, false]);
    const empty = await input('', false);
    const redo = key({ shiftKey: true });
    empty.composer.handleKey(redo.event);
    expect(empty.seen).toHaveLength(0);
    const nothing = key();
    empty.composer.handleKey(nothing.event);
    expect([empty.seen.length, nothing.prevented()]).toEqual([1, false]);
  });

  test('D2: lo deshecho sustituye al cuadro aunque haya texto nuevo, salvo editando', async () => {
    const runtime = await loadHarnessRuntime();
    const { editing } = await loadComposerModules();
    const target = new EventTarget();
    const prior = Object.getOwnPropertyDescriptor(globalThis, 'window');
    Object.defineProperty(globalThis, 'window', { value: target, configurable: true, writable: true });
    let text = 'nuevo';
    let busy = false;
    const stop = runtime.effectRoot(() => editing.watchDraftRestore({
      getText: () => text, isEditing: () => busy, getDraft: () => 'deshecho\nnuevo',
      setText: (value: string) => { text = value; }, autosize: () => {},
    }));
    runtime.flushSync();
    const replace = () => new CustomEvent('wa-draft-restored', { detail: { replace: true } });
    target.dispatchEvent(new Event('wa-draft-restored'));
    const afterDraft = text;
    busy = true;
    target.dispatchEvent(replace());
    const whileEditing = text;
    busy = false;
    target.dispatchEvent(replace());
    stop();
    if (prior) Object.defineProperty(globalThis, 'window', prior);
    else delete (globalThis as Record<string, unknown>).window;
    expect([afterDraft, whileEditing, text]).toEqual(['nuevo', 'nuevo', 'deshecho\nnuevo']);
  });
});

describe('interfaz y ajuste', () => {
  test('D1: barra sobre el cuadro, accesible', () => {
    const bar = read('src/components/whatsapp/conversation/UndoSendBar.svelte');
    expect(bar).toContain('UNDO_BUTTON_LABEL');
    expect(bar).toContain('undoSendLabel');
    expect(bar).toContain('<button');
    expect(bar).toContain('role="status"');
  });

  test('D1, D2 y D4: ConversationPane monta la barra, el atajo y libera al enviar una nota', () => {
    const pane = read('src/components/whatsapp/conversation/ConversationPane.svelte');
    for (const name of ['UndoSendBar', 'isUndoShortcut', 'undoSend', 'releaseSend', 'onundo']) expect(pane).toContain(name);
    expect(read('src/components/whatsapp/conversation/Composer.svelte')).toContain('onundo');
  });

  test('D3: Ajustes > Chats ofrece Apagado, 5, 10 y 20 s', () => {
    expect(read('src/components/whatsapp/settings/SettingsCategoryList.astro')).toContain("id: 'chats'");
    const section = read('src/components/whatsapp/settings/SettingsChats.astro');
    for (const fragment of ['data-settings-section="chats"', 'id="undo-send-delay"', 'Deshacer envío',
      'Apagado', '5 segundos', '10 segundos', '20 segundos', 'value="off"', 'value="5"', 'value="10"', 'value="20"']) {
      expect(section).toContain(fragment);
    }
    expect(read('src/components/whatsapp/SettingsPanel.astro')).toContain('<SettingsChats');
  });

  test('D3: Ajustes conecta el selector', () => {
    expect(read('src/scripts/settings.ts')).toContain('setupUndoSendSetting');
  });

  test('D5: el botón «Bloquear ahora» entrega lo retenido antes de bloquear', () => {
    const settings = read('src/scripts/settings.ts');
    const release = settings.indexOf('await releaseAllSends()');
    expect(release).toBeGreaterThan(-1);
    expect(settings.indexOf('await lockNow()')).toBeGreaterThan(release);
  });
});
