import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { findContacts, type ContactsPageFetcher } from '../../src/scripts/contact-search';
import type { Chat, ChatsListParams, ChatsListResult } from '../../src/types/wa';

function contact(jid: string, name: string): Chat {
  return {
    jid,
    name,
    kind: 'direct',
    last: null,
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    contact_only: true,
  };
}

function page(chats: Chat[], next: string | null = null): ChatsListResult {
  return { chats, next_cursor: next };
}

describe('findContacts sin estado', () => {
  test('pagina, filtra contact_only, quita duplicados y no guarda resultados', async () => {
    const calls: ChatsListParams[] = [];
    const pages: Record<string, ChatsListResult> = {
      start: page([contact('1@s.whatsapp.net', 'Ana'), { ...contact('2@s.whatsapp.net', 'Sin flag'), contact_only: false }], 'next-1'),
      'next-1': page([contact('1@s.whatsapp.net', 'Ana repetida'), contact('3@s.whatsapp.net', 'Luis')]),
    };
    const fetchPage: ContactsPageFetcher = async (params) => {
      calls.push(params);
      return params.cursor === null ? pages.start! : pages['next-1']!;
    };
    const first = await findContacts('  ana  ', true, fetchPage);
    expect(first.map((chat) => chat.name)).toEqual(['Ana', 'Luis']);
    expect(calls).toEqual([
      { filter: 'all', archived: false, query: 'ana', limit: 500, cursor: null },
      { filter: 'all', archived: false, query: 'ana', limit: 500, cursor: 'next-1' },
    ]);
    const second = await findContacts('luis', true, async (params) => {
      expect(params.query).toBe('luis');
      return page([contact('4@s.whatsapp.net', 'Luis Dos')]);
    });
    expect(second.map((chat) => chat.name)).toEqual(['Luis Dos']);
  });

  test('vacío, no nativo y errores devuelven lista vacía sin lanzar', async () => {
    let calls = 0;
    const fetchPage: ContactsPageFetcher = async () => {
      calls += 1;
      throw new Error('sin conexión');
    };
    expect(await findContacts('', true, fetchPage)).toEqual([]);
    expect(await findContacts('   ', true, fetchPage)).toEqual([]);
    expect(await findContacts('ana', false, fetchPage)).toEqual([]);
    expect(await findContacts('ana', true, fetchPage)).toEqual([]);
    expect(calls).toBe(1);
  });

  test('chats-store usa findContacts y conserva searchContacts/contactResults para la lista', () => {
    const source = readFileSync(
      new URL('../../src/scripts/chats-store.svelte.ts', import.meta.url),
      'utf8',
    );
    expect(source).toContain("from './contact-search'");
    expect(source).toContain('findContacts(');
    expect(source).toContain('contactResults = found');
    expect(source).toContain('searchContacts,');
  });
});
