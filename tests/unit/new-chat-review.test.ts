import { describe, expect, test } from 'bun:test';
import { looksLikeNumber, matchingContacts, isRetryable, newChatMoveFocus, shouldCloseNewChat } from '../../src/scripts/new-chat-logic';
import { computeVirtualWindow } from '../../src/scripts/chats-logic';

describe('revisión de Nuevo chat', () => {
 test('solo enseña guardados y Tú sin buscar; al buscar añade desconocidos después', () => {
  const rows = [
    { jid: 'u', name: 'Ana desconocida', phone: '+51 999', saved: false },
    { jid: 's', name: 'Zora guardada', phone: '+51 888', saved: true },
    { jid: 'o', name: 'Tú', phone: '+51 777', saved: true, own: true },
  ];
  expect(matchingContacts(rows, '').map(c => c.jid)).toEqual(['o','s']);
  expect(matchingContacts(rows, 'a').map(c => c.jid)).toEqual(['s','u']);
 });
 test('permite reintentar los tres fallos sin editar', () => {
  for (const status of ['unavailable','offline','limited'] as const) expect(isRetryable(status)).toBe(true);
  expect(isRetryable('not_found')).toBe(false);
 });
 test('reconoce enlaces habituales y rechaza hosts que los imitan', () => {
  expect(looksLikeNumber('https://wa.me/51999111222?text=hola')).toBe(true);
  expect(looksLikeNumber('https://api.whatsapp.com/send?phone=51999111222&text=hola')).toBe(true);
  expect(looksLikeNumber('https://wa.me.example.org/51999111222?text=hola')).toBe(false);
 });
 test('flechas alcanzan todas las filas con una ventana acotada para cinco mil', () => {
  let index=-1; for (let i=0;i<5000;i++) index=newChatMoveFocus(index,'ArrowDown',5000);
  expect(index).toBe(4999);
  const win=computeVirtualWindow({scrollTop:index*72,viewportHeight:500,count:5000,rowHeight:72});
  expect(win.start).toBeLessThanOrEqual(index); expect(win.end).toBeGreaterThan(index);
  expect(win.end-win.start).toBeLessThan(40);
 });
 test('Escape fuera del panel cierra salvo si hay diálogo abierto o ya se consumió', () => {
  expect(shouldCloseNewChat(false,false)).toBe(true);
  expect(shouldCloseNewChat(true,false)).toBe(false);
  expect(shouldCloseNewChat(false,true)).toBe(false);
 });
});

test('abrir chat externo o Archivados desplaza el panel, no lo hace una señal vacía', async () => {
  const { shouldDismissNewChat } = await import('../../src/scripts/new-chat-logic');
  expect(shouldDismissNewChat('open', '51999111222@s.whatsapp.net')).toBe(true);
  expect(shouldDismissNewChat('open', '')).toBe(false);
  expect(shouldDismissNewChat('panel', 'archived')).toBe(true);
  expect(shouldDismissNewChat('panel', 'list')).toBe(false);
});

test('el texto del enlace no se envía como parte de la búsqueda', async () => {
  const { numberSearchInput } = await import('../../src/scripts/new-chat-logic');
  expect(numberSearchInput('https://wa.me/51999111222?text=hola%20mundo')).toBe('51999111222');
  expect(numberSearchInput('https://api.whatsapp.com/send?phone=51999111222&text=hola')).toBe('51999111222');
});

test('los enlaces conservan un prefijo internacional explícito', async () => {
  const { numberSearchInput } = await import('../../src/scripts/new-chat-logic');
  const link = 'https://api.whatsapp.com/send?phone=+51999111222&text=hola';
  expect(looksLikeNumber(link)).toBe(true);
  expect(numberSearchInput(link)).toBe('+51999111222');
  expect(looksLikeNumber('https://wa.me/+51999111222')).toBe(true);
});
