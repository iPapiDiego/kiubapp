import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Chat } from '../../src/types/wa';
import { chatMenuItems } from '../../src/scripts/chat-actions';

const read = (path: string): string => readFileSync(join(import.meta.dir, '../..', path), 'utf8');
const chat = (over: Partial<Chat> = {}): Chat => ({
  jid: 'demo@s.whatsapp.net', name: 'Demo', kind: 'direct', last: null, unread: 0,
  pinned: false, archived: false, muted: false, favorite: false, ...over,
});

describe('«Ver estado» en el menú contextual del chat', () => {
  test('solo aparece cuando hay estado y respeta «Ver foto» arriba en la foto', () => {
    const handlers = { online: true, onopen() {}, oninfo() {}, onaction() {} };
    const without = chatMenuItems(chat(), handlers).map((item) => item.id);
    expect(without).not.toContain('status');
    const withStatus = chatMenuItems(chat(), { ...handlers, onstatus() {} });
    expect(withStatus.map((item) => item.id)).toEqual([
      'status', 'open', 'mark_unread', 'pin', 'mute', 'archive', 'info',
    ]);
    expect(withStatus[0]).toMatchObject({ id: 'status', label: 'Ver estado' });
    const onPhoto = chatMenuItems(chat(), { ...handlers, onstatus() {}, onphoto() {} });
    expect(onPhoto.map((item) => item.id).slice(0, 2)).toEqual(['photo', 'status']);
  });

  test('el host ofrece «Ver estado» con el jid del chat y el origen de la foto', () => {
    const host = read('src/components/whatsapp/ChatMenuHost.svelte');
    expect(host).toContain('statusPresence.tone(chat.jid)');
    expect(host).toContain('onstatus: hasStatus ? () => openStatusFromChat(jid, origin) : undefined');
    expect(host).toContain('target.origin ?? null');
    expect(host).toContain('statusPresence.start()');
    const menu = read('src/scripts/chat-menu.svelte.ts');
    expect(menu).toContain('origin: captureStatusOrigin(avatar)');
  });
});

describe('fila de chat con la foto como objetivo propio', () => {
  const row = read('src/components/whatsapp/ChatRow.svelte');

  test('no anida un botón dentro de otro y conserva listbox, teclado, menú y alto', () => {
    expect(row).not.toContain('<button\n  bind:this={rowEl}');
    expect(row).toContain('role="option"');
    expect(row).toContain('aria-selected={active}');
    expect(row).toContain('tabindex="-1"');
    expect(row).toContain('class="group/chatrow relative h-full w-full"');
    expect(row).toContain('oncontextmenu={');
    expect(row).toContain('openChatMenuFromRow');
    expect(row).toContain('h-11 w-11');
    expect(row).toContain('absolute left-gutter-md top-1/2 z-10 h-11 w-11 -translate-y-1/2');
    expect(row).toContain('aria-label={statusActionLabel(chat.name, statusTone)}');
    expect(row).toContain('openStatusFromChat(chat.jid, event.currentTarget as HTMLElement)');
    // El visual de la foto sigue dentro de la opción; el botón superpuesto es hermano.
    const option = row.slice(row.indexOf('role="option"'));
    const overlay = option.indexOf('{#if statusTone}');
    expect(overlay).toBeGreaterThan(-1);
    expect(option.slice(0, overlay)).not.toContain('<button');
    expect(option.slice(overlay)).toContain('<button');
  });

  test('el anillo sale del almacén compartido y la lista lo arranca una vez', () => {
    expect(row).toContain('statusPresence.tone(chat.jid)');
    expect(row).toContain('statusRingClass(statusTone)');
    expect(read('src/components/whatsapp/ChatListPane.svelte')).toContain('statusPresence.start()');
    expect(read('src/components/whatsapp/ChatListPane.svelte')).toContain('scroller?.focus({ preventScroll: true })');
    expect(read('src/components/whatsapp/ArchivedPane.svelte')).toContain('statusPresence.start()');
    expect(read('src/components/whatsapp/ChatListPane.svelte')).not.toContain('loadStatuses');
  });
});

describe('cabecera del chat: foto al estado, nombre e info accesibles', () => {
  const header = read('src/components/whatsapp/info/HeaderIdentity.svelte');

  test('la foto abre el estado si existe y la información si no', () => {
    expect(header).toContain('statusPresence.tone(chat.jid)');
    expect(header).toContain('statusRingClass(tone)');
    expect(header).toContain('statusActionLabel(chat.name, tone)');
    expect(header).toContain('if (tone) {');
    expect(header).toContain('openStatusFromChat(chat.jid, event.currentTarget as HTMLElement)');
    expect(header).toContain('toggleChatInfo(chat.jid)');
    expect(header).toContain('aria-expanded={tone ? undefined : expanded}');
    expect(header).toContain('statusPresence.start()');
  });

  test('el nombre y el menú de la foto conservan el acceso a la información', () => {
    expect(header).toContain('onclick={() => toggleChatInfo(chat.jid)}');
    expect(header).toContain("label: 'Ver información'");
    expect(header).toContain("label: 'Ver estado'");
    expect(header).toContain('Opciones de la foto de perfil');
  });
});