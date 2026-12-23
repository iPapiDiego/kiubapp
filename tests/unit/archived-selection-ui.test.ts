import { describe, expect, test } from 'bun:test';
import type { Chat } from '../../src/types/wa';
import { unarchiveChat } from '../../src/scripts/chats-logic';
import { resolveArchivedSelection } from '../../src/scripts/chats-selection';
import { onUnarchiveRequest, requestUnarchive } from '../../src/scripts/conversation-bus';

function chat(overrides: Partial<Chat> & { jid: string; name: string }): Chat {
  return {
    kind: 'direct',
    last: null,
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    ...overrides,
  };
}

function last(timestamp: number, preview = 'hola'): Chat['last'] {
  return { preview, from_me: false, timestamp, status: null };
}

describe('entrada en Archivados', () => {
  test('sin selección abre el primer chat archivado', () => {
    expect(resolveArchivedSelection(null, ['edificio', 'proyecto', 'envios'])).toBe(
      'edificio',
    );
  });

  test('conserva el archivado abierto mientras siga en la lista', () => {
    expect(resolveArchivedSelection('proyecto', ['edificio', 'proyecto'])).toBe('proyecto');
  });

  test('si el chat activo no está archivado abre el primero o queda vacío', () => {
    expect(resolveArchivedSelection('sofia', ['edificio', 'proyecto'])).toBe('edificio');
    expect(resolveArchivedSelection('sofia', [])).toBeNull();
  });

  test('al quedarse sin archivados devuelve null', () => {
    expect(resolveArchivedSelection('edificio', [])).toBeNull();
  });
});

describe('desarchivar desde la cabecera', () => {
  test('mueve el chat de archivados a activos como no archivado', () => {
    const active = [chat({ jid: 'sofia', name: 'Sofía', last: last(100) })];
    const archived = [
      chat({ jid: 'edificio', name: 'Edificio Mirador', archived: true, last: last(300) }),
      chat({ jid: 'proyecto', name: 'Proyecto Q4', archived: true, last: last(200) }),
    ];
    const result = unarchiveChat(active, archived, 'edificio');
    expect(result).not.toBeNull();
    expect(result?.active.map((item) => item.jid)).toEqual(['edificio', 'sofia']);
    expect(result?.active[0]?.archived).toBe(false);
    expect(result?.archived.map((item) => item.jid)).toEqual(['proyecto']);
  });

  test('no hace nada si el chat no estaba archivado', () => {
    expect(unarchiveChat([], [], 'fantasma')).toBeNull();
    expect(unarchiveChat([chat({ jid: 'sofia', name: 'Sofía' })], [], 'sofia')).toBeNull();
  });

  test('la petición de la cabecera llega a la lista y se puede cancelar', () => {
    const received: string[] = [];
    const stop = onUnarchiveRequest((jid) => received.push(jid));
    requestUnarchive('edificio');
    stop();
    requestUnarchive('proyecto');
    expect(received).toEqual(['edificio']);
  });
});
