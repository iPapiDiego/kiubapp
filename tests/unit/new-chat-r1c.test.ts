import { describe, expect, test } from 'bun:test';
import { looksLikeNumber, matchingContacts, createNumberSearch } from '../../src/scripts/new-chat-logic';

describe('Nuevo chat', () => {
 test('reconoce números y enlaces y filtra contactos sin consultar WhatsApp', () => {
  expect(looksLikeNumber('https://wa.me/51999111222')).toBe(true);
  expect(looksLikeNumber('+51 (999) 111-222')).toBe(true);
  expect(looksLikeNumber('Andrea')).toBe(false);
  const rows = [{ jid: 'a', name: 'Andrea', phone: '+51999111222' }];
  expect(matchingContacts(rows, '999 111')).toEqual(rows);
 });
 test('solo busca al solicitarlo y descarta respuestas anteriores', async () => {
  const pending: ((v: any) => void)[] = [];
  const calls: string[] = [];
  const search = createNumberSearch(async (action) => { calls.push(action); return new Promise((resolve) => pending.push(resolve)); });
  const first = search.prepare('111');
  const second = search.prepare('222');
  pending[1]({ status: 'ready', phone: '+222' }); await second;
  pending[0]({ status: 'ready', phone: '+111' }); await first;
  expect(search.result()?.phone).toBe('+222');
  expect(calls).toEqual(['prepare', 'prepare']);
  const third = search.lookup(); pending[2]({ status: 'found', jid: 'x', phone: '+222' }); await third;
  expect(calls).toEqual(['prepare', 'prepare', 'lookup']);
 });
});
