import { afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compile } from 'svelte/compiler';
import {
  attachment,
  beginComposerRig,
  endComposerRig,
  message,
  mountRig,
  runtime,
  setupComposerRig,
  textareaFocused,
  voiceOf,
  type Rig,
} from '../fixtures/composer-rig';
import { keyboardEvent } from '../fixtures/composer-harness';
import { compileComponent, settle } from '../fixtures/svelte-script-harness';
import { createRetryClientIds } from '../../src/scripts/rich-window';
import { clearQuickRepliesCache, type QuickReplyRepository } from '../../src/scripts/quick-replies-store';
import { holdSend, pendingUndo } from '../../src/scripts/undo-send';
import { RichOutbox } from '../../src/scripts/rich-outbox';
import { sortMessages, upsertMessage } from '../../src/scripts/conversation-logic';
import type { Message } from '../../src/types/wa';
import type { Sticker } from '../../src/types/rich';
import type { QuickReply, QuickReplySaveParams } from '../../src/types/quick-replies';

const dataUrl = (source: string): string =>
  `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;

const ROOT = join(import.meta.dir, '../..');
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');

function fakeQuickRepo(): QuickReplyRepository {
  const items: QuickReply[] = [{ id: 'a', shortcut: 'precio', text: 'Precio: 10' }];
  return {
    async list() { return items.map((item) => ({ ...item })); },
    async save(params: QuickReplySaveParams) {
      return { id: params.id ?? 'nuevo', shortcut: params.shortcut, text: params.text };
    },
    async remove() {},
    async order() {},
  };
}

function fill(rig: Rig, value: string): void {
  rig.api.text = value;
  rig.textarea.value = value;
  rig.textarea.selectionStart = value.length;
  rig.textarea.selectionEnd = value.length;
}

beforeAll(setupComposerRig);
beforeEach(() => {
  beginComposerRig();
  clearQuickRepliesCache();
});
afterEach(() => {
  clearQuickRepliesCache();
  endComposerRig();
});

describe('ComposerMenu: Encuesta, Ubicación y Contacto con los iconos del proyecto', () => {
  const source = read('src/components/whatsapp/conversation/ComposerMenu.svelte');

  test('añade las tres opciones sin perder las de adjuntos ni la navegación', () => {
    for (const text of ['Encuesta', 'Ubicación', 'Contacto']) expect(source).toContain(text);
    for (const icon of [
      "poll: 'check_box'", "location: 'location_on'", "contact: 'person'",
      "image: 'image'", "video: 'movie'", "document: 'description'", "audio: 'music_note'",
    ]) expect(source).toContain(icon);
    expect(source).toContain('KIND_ICON[item.kind]');
    expect(source).toContain('role="menuitem"');
    expect(source).toContain('nextMenuIndex(event.key, current, items.length)');
    expect(source).toContain('onclose(true)');
    expect(compile(source, { filename: 'ComposerMenu.svelte', generate: 'client' }).js.code.length)
      .toBeGreaterThan(0);
  });
});

describe('ComposerLayers: monta la ventana pedida con chat y cita fijos', () => {
  const source = read('src/components/whatsapp/conversation/ComposerLayers.svelte');

  test('cada tipo tiene su rama condicional y recibe chatJid/replyTo/onclose/onsent', () => {
    const cases = [
      ["open === 'poll'", 'PollComposer'],
      ["open === 'location'", 'LocationDialog'],
      ["open === 'contact'", 'ContactPicker'],
      ["open === 'sticker'", 'StickerPanel'],
    ] as const;
    for (const [condition, layer] of cases) {
      expect(source).toContain(condition);
      expect(source).toContain(`<${layer} {chatJid} replyTo={activeReply} {onclose} onsent={send} />`);
      expect(source.indexOf(`<${layer}`)).toBeGreaterThan(source.indexOf(condition));
    }
    expect(source).toContain("import type { RichSendKind } from '../../../scripts/composer-types'");
    expect(source).toContain('replyTo: string | null');
    expect(source).toContain('const openedToken = untrack(() => token);');
    expect(source).toContain('let activeReply = $state<string | null>(untrack(() => replyTo));');
    expect(source).toContain('onsent(message, usedReply, openedToken);');
    expect(compile(source, { filename: 'ComposerLayers.svelte', generate: 'server' }).js.code.length)
      .toBeGreaterThan(0);
    expect(compile(source, { filename: 'ComposerLayers.svelte', generate: 'client' }).js.code.length)
      .toBeGreaterThan(0);
  });
});

describe('ComposerLayers y Stickers: la cita se consume al primer envío correcto', () => {
  const layerStub = dataUrl('export default function Layer() {}');
  const layers = {
    './PollComposer.svelte': layerStub,
    './LocationDialog.svelte': layerStub,
    './ContactPicker.svelte': layerStub,
    './StickerPanel.svelte': layerStub,
  };

  test('ComposerLayers congela la cita, la pasa al envío y la quita para los siguientes', async () => {
    const scope = globalThis as unknown as {
      __layersCase?: { calls: [string | null, number][] };
    };
    scope.__layersCase = { calls: [] };
    const mount = await compileComponent<Record<string, unknown>>(
      'src/components/whatsapp/conversation/ComposerLayers.svelte',
      `({
        get activeReply() { return activeReply; },
        get openedToken() { return openedToken; },
        send
      })`,
      {
        ...layers,
        '../../../scripts/composer-types': dataUrl('export {}'),
        '../../../types/wa': dataUrl('export {}'),
      },
    );
    const mounted = mount({
      open: 'sticker', chatJid: 'chatA', replyTo: 'r1', token: 7,
      onclose() {},
      onsent: (_message: Message, reply: string | null, token: number) => {
        scope.__layersCase!.calls.push([reply, token]);
      },
    });
    try {
      const api = mounted.read() as {
        activeReply: string | null;
        openedToken: number;
        send(message: Message): void;
      };
      expect(api.activeReply).toBe('r1');
      expect(api.openedToken).toBe(7);
      api.send(message({ id: 's1' }));
      await settle();
      expect(scope.__layersCase.calls).toEqual([['r1', 7]]);
      expect(api.activeReply).toBeNull();
      api.send(message({ id: 's2' }));
      await settle();
      expect(scope.__layersCase.calls).toEqual([['r1', 7], [null, 7]]);
      const source = read('src/components/whatsapp/conversation/ComposerLayers.svelte');
      expect(source).toContain('replyTo={activeReply}');
    } finally {
      mounted.stop();
      delete scope.__layersCase;
    }
  });

  test('StickerPanel: fallo y reintento conservan cita y client_id; tras éxito va sin cita', async () => {
    const scope = globalThis as unknown as {
      __stickerCase?: {
        ids: ReturnType<typeof createRetryClientIds>;
        calls: { clientId: string; reply: string | null; stickerId: string }[];
        next: () => Message;
      };
    };
    let seq = 0;
    const sent = (status: Message['status']): Message =>
      message({ id: `0123456789AB4123800000000000000${seq}`, chat_jid: 'chatA', from_me: true, kind: 'sticker', status });
    const responses: Message[] = [sent('failed'), sent('sent'), sent('sent')];
    scope.__stickerCase = {
      ids: createRetryClientIds(() => `id-${++seq}`),
      calls: [],
      next: () => responses.shift()!,
    };
    const mount = await compileComponent<Record<string, unknown>>(
      'src/components/whatsapp/conversation/StickerPanel.svelte',
      '({ get recent() { return recent; }, get error() { return error; }, send })',
      {
        '../../../lib/tauri/rich': dataUrl(`
          export function waStickerImport() { return Promise.resolve(null); }
          export function waStickerList() { return Promise.resolve({ recent: [], saved: [] }); }
          export function waStickerOpen() { return Promise.resolve({ url: '', mime: 'image/webp', size: 1 }); }
          export function waStickerSetSaved() { return Promise.resolve(); }
        `),
        '../../../scripts/account-reset': dataUrl('export function revokeObjectUrl() {}'),
        '../../../scripts/rich-send': dataUrl(`
          export function sendSticker(chatJid, clientId, input) {
            const h = globalThis.__stickerCase;
            h.calls.push({ clientId, reply: input.reply_to, stickerId: input.sticker_id });
            return Promise.resolve(h.next());
          }
          export function richErrorMessage() { return 'No se pudo enviar.'; }
          export const STICKER_FORMAT_ERROR = 'Formato.';
        `),
        '../../../scripts/rich-window': dataUrl(`
          export function retryClientIds() { return globalThis.__stickerCase.ids; }
          export function isConfirmedMessageStatus(status) {
            return status === 'sent' || status === 'delivered' || status === 'read';
          }
          export function watchAccountLock() { return () => {}; }
        `),
        '../../ui/Icon.svelte': dataUrl('export default function Icon() {}'),
      },
    );
    const sticker: Sticker = { id: 'st-1', width: 64, height: 64, animated: false, saved: false };
    const props = { chatJid: 'chatA', replyTo: 'r1', onclose() {}, onsent() {} };
    const mounted = mount(props);
    try {
      const api = mounted.read() as {
        recent: Sticker[];
        error: string;
        send(sticker: Sticker): Promise<void>;
      };
      await api.send(sticker);
      await settle();
      expect(scope.__stickerCase.calls[0]).toEqual({ clientId: 'id-1', reply: 'r1', stickerId: 'st-1' });
      expect(api.error).not.toBe('');

      await api.send(sticker);
      await settle();
      expect(scope.__stickerCase.calls[1]).toEqual({ clientId: 'id-1', reply: 'r1', stickerId: 'st-1' });
      expect(api.error).toBe('');

      // ComposerLayers quita la cita de la ventana tras el éxito.
      mounted.set({ ...props, replyTo: null });
      await api.send(sticker);
      await settle();
      expect(scope.__stickerCase.calls[2]).toEqual({ clientId: 'id-2', reply: null, stickerId: 'st-1' });
    } finally {
      mounted.stop();
      delete scope.__stickerCase;
    }
  });
});

