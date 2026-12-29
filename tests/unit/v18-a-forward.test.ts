/**
 * 1.8.0 · Tarea A · C3: Reenviar con foto, búsqueda, fichas, vista previa y confirmación.
 */
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  TARGET_PAGE, destinations, destinationsTotal, forwardPreview, forwardPreviewList,
  limitDestinations, nextTargetLimit, toggleTarget,
} from '../../src/scripts/forward-logic';
import { compileComponent } from '../fixtures/svelte-script-harness';
import type { Chat, Message } from '../../src/types/wa';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const message = (extra: Partial<Message> = {}): Message => ({
  id: 'm', chat_jid: '34600000001@s.whatsapp.net', sender_jid: '34600000001@s.whatsapp.net',
  sender_name: 'Ana', from_me: false, timestamp: 100, kind: 'text', text: 'hola', caption: null,
  media: null, quoted: null, reactions: [], status: null, edited: false, starred: false, ...extra,
});
const media = (extra: Partial<NonNullable<Message['media']>> = {}) => ({
  mime: 'image/jpeg', size: 1200, duration_s: 0, file_name: 'foto.jpg', has_thumb: true, ...extra,
});
const chat = (jid: string, name: string, extra: Partial<Chat> = {}): Chat => ({
  jid, name, kind: jid.endsWith('@g.us') ? 'group' : 'direct', unread: 0, pinned: false,
  archived: false, muted: false, favorite: false, last: null, ...extra,
} as Chat);

describe('C3 · vista previa de lo que se reenvía', () => {
  test('texto plano con su contenido', () => {
    expect(forwardPreview(message({ text: '  Hola a todos  ' }))).toMatchObject({
      kind: 'text', label: 'Texto', text: 'Hola a todos', name: '', thumb: false,
    });
  });

  test('foto o vídeo: miniatura ya disponible y pie como texto', () => {
    const photo = forwardPreview(message({
      kind: 'image', text: null, caption: 'La cala', media: media({ file_name: 'cala.jpg' }),
    }));
    expect(photo).toMatchObject({
      kind: 'media', label: 'Foto', text: 'La cala', name: 'cala.jpg', mime: 'image/jpeg', thumb: true,
    });
    const noThumb = forwardPreview(message({
      kind: 'video', text: null, caption: null, media: media({ mime: 'video/mp4', file_name: 'clip.mp4', has_thumb: false }),
    }));
    expect(noThumb).toMatchObject({ kind: 'media', label: 'Vídeo', thumb: false, name: 'clip.mp4' });
  });

  test('documento con nombre, tipo y tamaño', () => {
    const doc = forwardPreview(message({
      kind: 'document', text: null, media: media({ mime: 'application/pdf', file_name: 'menú.pdf', size: 42000, has_thumb: false }),
    }));
    expect(doc).toMatchObject({
      kind: 'document', label: 'Documento', name: 'menú.pdf', mime: 'application/pdf', thumb: false,
    });
    expect(doc.size).toBe(42000);
  });

  test('«ver una vez» nunca enseña contenido, ni texto ni miniatura ni nombre', () => {
    const locked = forwardPreview(message({
      kind: 'image', view_once: true, text: 'secreto', caption: 'secreto', media: media({ file_name: 'secreto.jpg' }),
    }));
    expect(locked.kind).toBe('locked');
    expect(locked.text).toBe('');
    expect(locked.name).toBe('');
    expect(locked.mime).toBe('');
    expect(locked.thumb).toBe(false);
    const marker = forwardPreview(message({ kind: 'unsupported', view_once: true, text: 'secreto', media: media() }));
    expect(marker.kind).toBe('locked');
    expect(JSON.stringify(marker)).not.toContain('secreto');
  });

  test('lista de vista previa: enseña las primeras y cuenta el resto', () => {
    const messages = [message({ id: 'a' }), message({ id: 'b', kind: 'image', text: null, media: media() }),
      message({ id: 'c', kind: 'document', text: null, media: media({ file_name: 'x.pdf', mime: 'application/pdf' }) }),
      message({ id: 'd' })];
    const list = forwardPreviewList(messages, 2);
    expect(list.items.map((item) => item.id)).toEqual(['a', 'b']);
    expect(list.more).toBe(2);
    expect(forwardPreviewList(messages).more).toBe(0);
  });
});

describe('C3 · destinos fluidos con cientos de chats', () => {
  test('paginación de filas: solo se pintan las primeras y «Mostrar más» avanza', () => {
    expect(TARGET_PAGE).toBeGreaterThanOrEqual(20);
    expect(TARGET_PAGE).toBeLessThanOrEqual(60);
    expect(nextTargetLimit(TARGET_PAGE, 120)).toBe(Math.min(120, TARGET_PAGE * 2));
    expect(nextTargetLimit(TARGET_PAGE, 10)).toBe(10);
    const list = {
      recent: Array.from({ length: TARGET_PAGE }, (_, i) => chat(`1${i}@s.whatsapp.net`, `R${i}`)),
      groups: Array.from({ length: 5 }, (_, i) => chat(`2${i}@g.us`, `G${i}`)),
      contacts: Array.from({ length: 5 }, (_, i) => chat(`3${i}@s.whatsapp.net`, `C${i}`)),
    };
    const limited = limitDestinations(list, TARGET_PAGE + 3);
    expect(destinationsTotal(limited)).toBe(TARGET_PAGE + 3);
    expect(limited.groups).toHaveLength(3);
    expect(limited.contacts).toHaveLength(0);
    expect(destinationsTotal(list)).toBe(TARGET_PAGE + 10);
  });

  test('600 chats: filtrar y ordenar sigue siendo inmediato', () => {
    const many = Array.from({ length: 600 }, (_, index) => chat(
      `${34600000000 + index}@s.whatsapp.net`,
      `${index % 2 === 0 ? 'Grupo' : 'Persona'} ${String(index).padStart(3, '0')}`,
      index % 3 === 0 ? { last: { preview: '', timestamp: 1000 + index, from_me: false, kind: 'text', status: null } } : {},
    ));
    const started = performance.now();
    const found = destinations(many, [], '', null);
    const filtered = destinations(many, [], 'persona 599', null);
    const elapsed = performance.now() - started;
    expect(destinationsTotal(found)).toBe(600);
    expect(filtered.recent).toHaveLength(0);
    expect(filtered.contacts.map((item) => item.name)).toEqual(['Persona 599']);
    expect(elapsed).toBeLessThan(150);
  });

  test('quitar una ficha elegida reutiliza toggleTarget y respeta el máximo', () => {
    const selected = [chat('1@s.whatsapp.net', 'A'), chat('2@s.whatsapp.net', 'B')];
    expect(toggleTarget(selected, selected[0]!).map((item) => item.jid)).toEqual(['2@s.whatsapp.net']);
  });
});

describe('C3 · componentes de Reenviar', () => {
  const dialog = read('src/components/whatsapp/conversation/ForwardDialog.svelte');
  const targets = read('src/components/whatsapp/conversation/ForwardTargets.svelte');

  test('ForwardTargets usa fotos con el servicio existente solo en filas visibles y suelta al salir', () => {
    expect(targets).toContain('subscribeChatAvatar');
    expect(targets).toContain('loadChatAvatar');
    expect(targets).toContain('initialsFor');
    expect(targets).toContain('IntersectionObserver');
    expect(targets).toMatch(/rootMargin:/);
    expect(targets).toMatch(/return \(\) => \{[\s\S]{0,160}(?:observer\?\.disconnect\(\)|stop\?\.\(\))/);
    expect(targets).toContain('@attach visibleAvatar(chat.jid)');
    expect(targets).not.toContain('{@const');
    expect(targets).not.toContain('use:visibleAvatar');
    expect(targets).toContain('limitDestinations');
    expect(targets).toContain('nextTargetLimit');
    expect(targets).toContain('data-private');
    expect(targets).toContain('type="checkbox"');
    expect(targets).toContain('checked=');
  });

  test('ForwardDialog: búsqueda con icono, fotos, fichas, vista previa y confirmación con destinatarios', () => {
    expect(dialog).toContain('Icon name="search"');
    expect(dialog).toContain('forwardPreviewList');
    expect(dialog).toContain('loadThumbnail');
    expect(dialog).toContain('subscribeChatAvatar');
    expect(dialog).toContain('loadChatAvatar');
    expect(dialog).toContain('initialsFor');
    expect(dialog).toContain('data-private');
    expect(dialog).toMatch(/Quitar|quit/);
    expect(dialog).toContain('forwarding.confirm(selected)');
    expect(dialog).toContain('back()');
    expect(dialog).toContain('confirmButton?.focus()');
    expect(dialog).toContain('@attach visibleAvatar(chat.jid)');
    expect(dialog).not.toContain('{@const');
    expect(dialog).not.toContain('use:visibleAvatar');
    expect(dialog).not.toContain('height: min(36rem');
  });

  test('el diálogo no fija alto rígido y deja que el contenido lo ajuste', () => {
    expect(dialog).toMatch(/\.forward-dialog\[open\][\s\S]*?height:\s*fit-content/);
    expect(dialog).toMatch(/\.forward-dialog\[open\][\s\S]*?max-height:/);
    expect(dialog).not.toMatch(/(?:^|[\s;])height:\s*min\(/);
  });

  test('la vista previa nunca enseña un mensaje «ver una vez»', () => {
    const preview = read('src/scripts/forward-logic.ts');
    expect(preview).toMatch(/view_once[\s\S]{0,160}locked/);
    expect(dialog).not.toMatch(/message\.view_once[\s\S]{0,80}(?:src=|text)/);
  });

  test('la acción de foto de ForwardTargets pide solo al entrar en pantalla y suelta al salir', async () => {
    const dataUrl = (source: string): string =>
      `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
    const state = { subs: [] as string[], unsubs: [] as string[], loads: [] as string[], calls: 0 };
    (globalThis as Record<string, unknown>).__avatarTest = state;
    const instances: FakeIntersectionObserver[] = [];
    class FakeIntersectionObserver {
      disconnected = 0;
      constructor(public callback: (entries: { isIntersecting: boolean }[]) => void) { instances.push(this); }
      observe(): void {}
      disconnect(): void { this.disconnected += 1; }
      fire(isIntersecting: boolean): void { this.callback([{ isIntersecting }]); }
    }
    const original = (globalThis as Record<string, unknown>).IntersectionObserver;
    (globalThis as Record<string, unknown>).IntersectionObserver = FakeIntersectionObserver;
    try {
      const mount = await compileComponent<{ list: unknown; selected: Chat[]; max: number; ontoggle: () => void }>(
        'src/components/whatsapp/conversation/ForwardTargets.svelte',
        '({ visibleAvatar })',
        {
          '../../../lib/platform': dataUrl('export function isTauriRuntime() { return true; }'),
          '../../../scripts/chat-avatar': dataUrl(
            'const s = globalThis.__avatarTest;'
            + 'export function subscribeChatAvatar(jid, fn) { s.subs.push(jid); fn("data:image/png;base64,AAA"); s.calls += 1; return () => { s.unsubs.push(jid); }; }'
            + 'export function loadChatAvatar(jid) { s.loads.push(jid); return Promise.resolve(null); }',
          ),
          '../../../scripts/chats-logic': dataUrl('export function initialsFor(name) { return name.slice(0, 2); }'),
          '../../ui/Icon.svelte': dataUrl('export default function Icon() {}'),
        },
      );
      const mounted = mount({ list: { recent: [], groups: [], contacts: [] }, selected: [], max: 5, ontoggle: () => {} });
      const api = mounted.read() as {
        visibleAvatar: (jid: string) => (node: { closest: (selector: string) => null }) => () => void;
      };
      const node = { closest: () => null };
      const cleanup = api.visibleAvatar('34600000001@s.whatsapp.net')(node);
      expect(instances).toHaveLength(1);
      expect(state.subs).toEqual([]);
      expect(state.loads).toEqual([]);
      // Aún fuera de pantalla: no se pide nada.
      instances[0]!.fire(false);
      expect(state.subs).toEqual([]);
      expect(state.loads).toEqual([]);
      // Entra en pantalla: una sola suscripción y una sola petición.
      instances[0]!.fire(true);
      instances[0]!.fire(true);
      expect(state.subs).toEqual(['34600000001@s.whatsapp.net']);
      expect(state.loads).toEqual(['34600000001@s.whatsapp.net']);
      expect(state.calls).toBe(1);
      // Al desmontar: corta el observador y suelta la suscripción.
      cleanup();
      expect(state.unsubs).toEqual(['34600000001@s.whatsapp.net']);
      expect(instances[0]!.disconnected).toBeGreaterThanOrEqual(1);
      mounted.stop();
    } finally {
      if (original === undefined) delete (globalThis as Record<string, unknown>).IntersectionObserver;
      else (globalThis as Record<string, unknown>).IntersectionObserver = original;
      delete (globalThis as Record<string, unknown>).__avatarTest;
    }
  });
});
