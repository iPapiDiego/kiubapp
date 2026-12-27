import { describe, expect, test } from 'bun:test';
import {
  buildSearchIndex,
  chatContextLabel,
  searchCommands,
  type PaletteChatCandidate,
} from '../../src/scripts/command-search';
import type { PaletteCommand } from '../../src/scripts/command-registry';
import type { Chat } from '../../src/types/wa';

export function syntheticChat(index: number, overrides: Partial<Chat> = {}): Chat {
  const names = [
    'Ana María',
    'José Pérez',
    'Comunidad Vecinal',
    'Canal de Noticias',
    'Equipo de Diseño',
    'Familia',
    'Trabajo',
    'Amigos del barrio',
    'Tienda',
    'Médico',
  ];
  return {
    jid: `521555${String(index).padStart(7, '0')}@s.whatsapp.net`,
    name: `${names[index % names.length]} ${index}`,
    kind: 'direct',
    last: { preview: 'Hola', from_me: false, timestamp: 1_700_000_000 - index, status: 'read' },
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    ...overrides,
  };
}

const commands: PaletteCommand[] = [
  {
    id: 'section:chats',
    title: 'Chats',
    subtitle: 'Sección',
    group: 'section',
    keywords: ['conversaciones'],
    run: () => {},
  },
  {
    id: 'section:media',
    title: 'Galería',
    subtitle: 'Sección',
    group: 'section',
    keywords: ['fotos', 'multimedia'],
    run: () => {},
  },
  {
    id: 'setting:appearance',
    title: 'Apariencia',
    subtitle: 'Ajustes',
    group: 'setting',
    keywords: ['colores', 'tema'],
    run: () => {},
  },
  {
    id: 'action:theme-dark',
    title: 'Tema oscuro',
    subtitle: 'Apariencia',
    group: 'action',
    keywords: ['modo oscuro', 'noche'],
    run: () => {},
  },
  {
    id: 'action:mark-open-read',
    title: 'Marcar como leído el chat abierto',
    subtitle: 'Chat abierto',
    group: 'action',
    keywords: ['marcar como leido', 'visto'],
    run: () => {},
  },
];

function candidates(): PaletteChatCandidate[] {
  return [
    { chat: syntheticChat(1, { name: 'José Pérez' }), group: 'chats' },
    { chat: syntheticChat(2, { name: 'Canal de Noticias', kind: 'channel' }), group: 'channels' },
    {
      chat: syntheticChat(3, { name: 'Comunidad Vecinal', kind: 'group', is_community: true }),
      group: 'communities',
    },
    { chat: syntheticChat(4, { name: 'Viejo Amigo', archived: true }), group: 'archived' },
    { chat: syntheticChat(5, { name: 'Ana Contacto', contact_only: true }), group: 'contacts' },
    { chat: syntheticChat(6, { name: 'Ana María' }), group: 'chats' },
  ];
}

describe('búsqueda de la paleta', () => {
  const index = buildSearchIndex(commands, candidates());

  test('vacía devuelve chats recientes solo de la lista activa', () => {
    const results = searchCommands(index, '');
    expect(results.map((result) => result.title)).toEqual(['José Pérez', 'Ana María']);
    expect(results.every((result) => result.kind === 'chat')).toBe(true);
    expect(results.every((result) => result.subtitle === 'Chat')).toBe(true);
    expect(searchCommands(index, '   ', { recentLimit: 1 })).toHaveLength(1);
  });

  test('busca sin distinguir mayúsculas ni tildes y por palabras', () => {
    expect(searchCommands(index, 'JOSE')[0]?.title).toBe('José Pérez');
    expect(searchCommands(index, 'jose perez')[0]?.title).toBe('José Pérez');
    const leido = searchCommands(index, 'marcar leido');
    expect(leido.some((result) => result.command?.id === 'action:mark-open-read')).toBe(true);
    expect(searchCommands(index, 'GALERIA').some((result) => result.command?.id === 'section:media')).toBe(
      true,
    );
  });

  test('incluye archivados, canales, comunidades y contactos', () => {
    expect(searchCommands(index, 'viejo')[0]?.subtitle).toBe('Archivado');
    expect(searchCommands(index, 'noticias')[0]?.subtitle).toBe('Canal');
    expect(searchCommands(index, 'vecinal')[0]?.subtitle).toBe('Comunidad');
    expect(searchCommands(index, 'ana contacto')[0]?.subtitle).toBe('Contacto');
    expect(searchCommands(index, 'archivado').map((result) => result.title)).toContain('Viejo Amigo');
    expect(searchCommands(index, 'canal').map((result) => result.title)).toContain('Canal de Noticias');
  });

  test('ordena chats por nombre, luego comandos por título y al final chats por metadatos', () => {
    const results = searchCommands(index, 'a');
    const kinds = results.map((result) => result.kind);
    const firstCommand = kinds.findIndex((kind) => kind !== 'chat');
    const firstSection = kinds.indexOf('section');
    const firstSetting = kinds.indexOf('setting');
    const firstAction = kinds.indexOf('action');
    expect(firstCommand).toBeGreaterThan(0);
    expect(kinds.slice(0, firstCommand).every((kind) => kind === 'chat')).toBe(true);
    expect(firstSection).toBeGreaterThan(-1);
    expect(firstSetting).toBeGreaterThan(firstSection);
    expect(firstAction).toBeGreaterThan(firstSetting);
    const lastCommand = Math.max(
      kinds.lastIndexOf('section'),
      kinds.lastIndexOf('setting'),
      kinds.lastIndexOf('action'),
    );
    expect(kinds.slice(firstCommand, lastCommand + 1)).not.toContain('chat');
    expect(kinds.lastIndexOf('chat')).toBeGreaterThan(lastCommand);
  });

  test('prioriza coincidencia exacta o por prefijo sobre una parte del nombre', () => {
    const docs: PaletteChatCandidate[] = [
      { chat: syntheticChat(10, { name: 'María José' }), group: 'chats' },
      { chat: syntheticChat(11, { name: 'José' }), group: 'chats' },
      { chat: syntheticChat(12, { name: 'José Manuel' }), group: 'chats' },
    ];
    const local = buildSearchIndex([], docs);
    expect(searchCommands(local, 'jose').map((result) => result.title)).toEqual([
      'José',
      'José Manuel',
      'María José',
    ]);
  });

  test('respeta acciones no disponibles y limita resultados', () => {
    let available = false;
    const conditional: PaletteCommand[] = [
      ...commands,
      {
        id: 'action:lock-app',
        title: 'Bloquear la app',
        group: 'action',
        keywords: ['bloquear'],
        available: () => available,
        run: () => {},
      },
    ];
    const local = buildSearchIndex(conditional, candidates());
    expect(searchCommands(local, 'bloquear')).toHaveLength(0);
    available = true;
    expect(searchCommands(local, 'bloquear')[0]?.command?.id).toBe('action:lock-app');
  });

  test('sin coincidencias devuelve una lista vacía', () => {
    expect(searchCommands(index, 'zzzzzz')).toEqual([]);
  });

  test('etiqueta el contexto de cada tipo de chat', () => {
    const list = candidates();
    expect(list.map(chatContextLabel)).toEqual([
      'Chat',
      'Canal',
      'Comunidad',
      'Archivado',
      'Contacto',
      'Chat',
    ]);
  });
});

describe('rendimiento con chats sintéticos', () => {
  function measure(count: number) {
    const chats: PaletteChatCandidate[] = Array.from({ length: count }, (_, index) => ({
      chat: syntheticChat(index),
      group: 'chats',
    }));
    const startBuild = performance.now();
    const index = buildSearchIndex(commands, chats);
    const buildMs = performance.now() - startBuild;
    const queries = ['ana', 'jose', 'comunidad', 'zz', 'a', 'tema oscuro'];
    const times: number[] = [];
    for (const query of queries) {
      const start = performance.now();
      searchCommands(index, query);
      times.push(performance.now() - start);
    }
    const sorted = [...times].sort((a, b) => a - b);
    return {
      buildMs,
      medianMs: sorted[Math.floor(sorted.length / 2)] ?? 0,
      maxMs: sorted.at(-1) ?? 0,
      sample: queries.map((query, index) => `${query}:${times[index]!.toFixed(2)}ms`).join(' '),
    };
  }

  test('1.000 chats busca en menos de 50 ms', () => {
    const result = measure(1000);
    expect(result.medianMs).toBeLessThan(50);
    expect(result.maxMs).toBeLessThan(50);
  });

  test('5.000 chats mantiene la búsqueda acotada', () => {
    const result = measure(5000);
    expect(result.medianMs).toBeLessThan(50);
  });
});
