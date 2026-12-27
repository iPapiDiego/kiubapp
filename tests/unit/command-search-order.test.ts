import { describe, expect, test } from 'bun:test';
import {
  buildSearchIndex,
  searchCommands,
  type PaletteChatCandidate,
} from '../../src/scripts/command-search';
import type { PaletteCommand } from '../../src/scripts/command-registry';
import type { Chat } from '../../src/types/wa';

function chat(jid: string, name: string, kind: Chat['kind'] = 'direct'): Chat {
  return {
    jid: `${jid}@s.whatsapp.net`,
    name,
    kind,
    last: null,
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
  };
}

const commands: PaletteCommand[] = [
  { id: 'section:chats', title: 'Chats', subtitle: 'Sección', group: 'section', run: () => {} },
  {
    id: 'section:archivados',
    title: 'Archivados',
    subtitle: 'Sección',
    group: 'section',
    run: () => {},
  },
  {
    id: 'section:canales',
    title: 'Canales',
    subtitle: 'Sección',
    group: 'section',
    run: () => {},
  },
  {
    id: 'action:theme-dark',
    title: 'Tema oscuro',
    subtitle: 'Apariencia',
    group: 'action',
    run: () => {},
  },
  {
    id: 'setting:appearance',
    title: 'Apariencia',
    subtitle: 'Ajustes',
    group: 'setting',
    run: () => {},
  },
];

function candidates(): PaletteChatCandidate[] {
  return [
    { chat: chat('1', 'Persona Uno'), group: 'chats' },
    { chat: chat('2', 'Viejo Amigo'), group: 'archived' },
    { chat: chat('3', 'Noticias Uno', 'channel'), group: 'channels' },
    { chat: chat('4', 'Vecinos', 'group'), group: 'communities' },
  ];
}

describe('orden de resultados de la paleta', () => {
  const index = buildSearchIndex(commands, candidates());

  test('«chats» muestra la sección antes que los chats que solo coinciden por metadatos', () => {
    const results = searchCommands(index, 'chats');
    const section = results.findIndex((result) => result.command?.id === 'section:chats');
    const metaChat = results.findIndex((result) => result.title === 'Persona Uno');
    expect(section).toBeGreaterThan(-1);
    expect(metaChat).toBeGreaterThan(-1);
    expect(section).toBeLessThan(metaChat);
  });

  test('«archivados» y «canales» muestran la sección antes que sus chats por metadatos', () => {
    const archived = searchCommands(index, 'archivados');
    const archivedSection = archived.findIndex(
      (result) => result.command?.id === 'section:archivados',
    );
    const archivedChat = archived.findIndex((result) => result.title === 'Viejo Amigo');
    expect(archivedSection).toBeGreaterThan(-1);
    expect(archivedChat).toBeGreaterThan(-1);
    expect(archivedSection).toBeLessThan(archivedChat);

    const channels = searchCommands(index, 'canales');
    const channelsSection = channels.findIndex(
      (result) => result.command?.id === 'section:canales',
    );
    const channelChat = channels.findIndex((result) => result.title === 'Noticias Uno');
    expect(channelsSection).toBeGreaterThan(-1);
    expect(channelChat).toBeGreaterThan(-1);
    expect(channelsSection).toBeLessThan(channelChat);
  });

  test('comandos con título prefijo van antes que chats que solo coinciden por metadatos', () => {
    const results = searchCommands(index, 'canal');
    const section = results.findIndex((result) => result.command?.id === 'section:canales');
    const metaChat = results.findIndex((result) => result.title === 'Noticias Uno');
    expect(section).toBeGreaterThan(-1);
    expect(metaChat).toBeGreaterThan(-1);
    expect(section).toBeLessThan(metaChat);
  });

  test('un chat cuyo nombre coincide sigue primero, aunque el comando sea exacto', () => {
    const withNamed = buildSearchIndex(commands, [
      { chat: chat('10', 'Chats de amigos'), group: 'chats' },
      { chat: chat('11', 'Persona Uno'), group: 'chats' },
      { chat: chat('12', 'Canal Oficial', 'channel'), group: 'channels' },
    ]);
    const chats = searchCommands(withNamed, 'chats');
    expect(chats[0]?.title).toBe('Chats de amigos');
    expect(chats.some((result) => result.command?.id === 'section:chats')).toBe(true);
    const canal = searchCommands(withNamed, 'canal');
    expect(canal[0]?.title).toBe('Canal Oficial');
    expect(canal.some((result) => result.command?.id === 'section:canales')).toBe(true);
  });

  test('los comandos con título exacto o prefijo conservan el orden de grupo', () => {
    const results = searchCommands(index, 'a');
    const kinds = results.map((result) => result.kind);
    const firstSection = kinds.indexOf('section');
    const firstSetting = kinds.indexOf('setting');
    const firstAction = kinds.indexOf('action');
    expect(firstSection).toBeGreaterThan(-1);
    expect(firstSetting).toBeGreaterThan(firstSection);
    expect(firstAction).toBeGreaterThan(firstSetting);
  });
});
