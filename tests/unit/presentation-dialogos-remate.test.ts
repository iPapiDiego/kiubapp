/** Remate de presentación: diálogos que se desmontan, foco y franja única. */
import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const DIALOG_COMPONENTS = [
  'src/components/whatsapp/command/CommandPalette.svelte',
  'src/components/whatsapp/conversation/ActionModal.svelte',
  'src/components/whatsapp/conversation/ForwardDialog.svelte',
  'src/components/whatsapp/conversation/ContactPicker.svelte',
  'src/components/whatsapp/conversation/LocationDialog.svelte',
  'src/components/whatsapp/conversation/PollComposer.svelte',
  'src/components/whatsapp/gallery/GalleryLightbox.svelte',
  'src/components/whatsapp/profile/ProfileQrDialog.svelte',
  'src/components/whatsapp/status/StatusComposer.svelte',
  'src/components/whatsapp/status/StatusPhotoDialog.svelte',
];

const originalDocument = globalThis.document;

afterEach(() => {
  globalThis.document = originalDocument;
});

describe('remate · si el diálogo se desmonta sin cerrarse la franja no se pierde', () => {
  test('indicatorDialog avisa al desmontar y placeIndicator devuelve la franja al host', async () => {
    const layer = await import('../../src/scripts/presentation-layer');
    const makeParent = (tag: string) => {
      const parent = {
        tag,
        isConnected: true,
        children: [] as unknown[],
        append(node: unknown) {
          const child = node as { parentElement: unknown };
          child.parentElement = parent;
          parent.children.push(node);
        },
      };
      return parent;
    };
    const host = makeParent('host');
    const dialog = makeParent('dialog') as ReturnType<typeof makeParent> & {
      isConnected: boolean;
      open?: boolean;
    };
    const attrs = new Map<string, string>([['popover', 'manual']]);
    let popoverOpen = false;
    const shell = {
      parentElement: host as unknown,
      hasAttribute: (name: string) => attrs.has(name),
      removeAttribute: (name: string) => { attrs.delete(name); },
      setAttribute: (name: string, value: string) => { attrs.set(name, value); },
      matches: (selector: string) => selector === ':popover-open' && popoverOpen,
      hidePopover: () => { popoverOpen = false; },
      showPopover: () => { popoverOpen = true; },
    };
    const released: unknown[] = [];
    layer.setIndicatorRelease((node) => {
      released.push(node);
      layer.placeIndicator(shell as never, host as never, null);
    });
    try {
      layer.placeIndicator(shell as never, host as never, dialog as never);
      expect(shell.parentElement).toBe(dialog);
      expect(popoverOpen).toBe(false);
      // El componente se desmonta sin close(): la acción avisa y la franja vuelve.
      const detach = layer.indicatorDialog(dialog as never);
      detach();
      expect(released).toEqual([dialog]);
      expect(shell.parentElement).toBe(host);
      expect(attrs.get('popover')).toBe('manual');
      expect(popoverOpen).toBe(true);
    } finally {
      layer.setIndicatorRelease(null);
    }
  });

  test('todos los diálogos Svelte registran la acción y el indicador la usa', () => {
    const indicator = read('src/components/whatsapp/presentation/PresentationIndicator.svelte');
    expect(indicator).toContain('setIndicatorRelease(release)');
    expect(indicator).toContain('focusInsideDialog');
    for (const file of DIALOG_COMPONENTS) {
      const source = read(file);
      expect(source).toContain('@attach indicatorDialog');
      expect(source).toMatch(/<dialog[\s\S]*@attach indicatorDialog/);
    }
  });

  test('lock-dialogs no cuenta la franja como contenido del diálogo', async () => {
    const strip = { matches: (selector: string) => selector === '[data-presentation-indicator]' };
    const open = {
      open: true, isConnected: true, firstElementChild: { matches: () => false },
      close() { this.open = false; },
      showModal() { this.open = true; },
    };
    const onlyStrip = {
      open: true, isConnected: true, firstElementChild: strip,
      close() { this.open = false; },
      showModal() { this.open = true; },
    };
    globalThis.document = {
      getElementById: () => null,
      querySelectorAll: () => [open, onlyStrip].filter((dialog) => dialog.open),
      activeElement: null,
    } as unknown as Document;
    const lock = await import('../../src/scripts/lock-dialogs');
    lock.suspendDialogs();
    expect([open.open, onlyStrip.open]).toEqual([false, false]);
    lock.resumeDialogs();
    await Promise.resolve();
    expect(open.open).toBe(true);
    expect(onlyStrip.open).toBe(false);
  });

  test('focusInsideDialog deja el foco dentro del diálogo y nunca en body', async () => {
    const layer = await import('../../src/scripts/presentation-layer');
    const focused: string[] = [];
    const input = {
      focus: () => { focused.push('input'); (globalThis.document as { activeElement: unknown }).activeElement = input; },
    };
    const shellButton = { focus: () => { focused.push('shell'); } };
    const dialog = {
      isConnected: true,
      open: true,
      hasAttribute: () => false,
      setAttribute: () => {},
      focus: () => { focused.push('dialog'); (globalThis.document as { activeElement: unknown }).activeElement = dialog; },
      querySelectorAll: () => [input, shellButton],
      querySelector: () => null,
    };
    const shell = { contains: (node: unknown) => node === shellButton };
    globalThis.document = { activeElement: null } as unknown as Document;
    layer.focusInsideDialog(dialog as never, shell as never);
    expect(focused).toEqual(['input']);
    expect(globalThis.document.activeElement as unknown).toBe(input);
    // Sin controles fuera de la franja enfoca al propio diálogo.
    dialog.querySelectorAll = () => [shellButton];
    dialog.hasAttribute = () => false;
    layer.focusInsideDialog(dialog as never, shell as never);
    expect(focused).toEqual(['input', 'dialog']);
    expect(globalThis.document.activeElement as unknown).toBe(dialog);
  });
});
