import { afterEach, describe, expect, test } from 'bun:test';
import {
  getCommand,
  listCommands,
  registerCommand,
  subscribeCommands,
  unregisterCommand,
} from '../../src/scripts/command-registry';
import {
  registerBuiltinCommands,
  type BuiltinCommandDeps,
} from '../../src/scripts/command-builtins';
import { buildSearchIndex, searchCommands } from '../../src/scripts/command-search';
import type { Chat } from '../../src/types/wa';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function testCommand(id: string) {
  let runs = 0;
  const dispose = registerCommand({
    id,
    title: `Prueba ${id}`,
    run: () => {
      runs += 1;
    },
  });
  cleanups.push(dispose);
  return { dispose, runs: () => runs };
}

describe('registro de comandos de la paleta', () => {
  test('registrar, listar, consultar y quitar acciones', () => {
    const a = testCommand('test:registry-a');
    const b = testCommand('test:registry-b');
    expect(listCommands().map((command) => command.id)).toContain('test:registry-a');
    expect(getCommand('test:registry-b')?.title).toBe('Prueba test:registry-b');
    expect(unregisterCommand('test:registry-a')).toBe(true);
    expect(unregisterCommand('test:registry-a')).toBe(false);
    expect(listCommands().map((command) => command.id)).not.toContain('test:registry-a');
    expect(getCommand('test:registry-a')).toBeUndefined();
    expect(getCommand('test:registry-b')?.group).toBe('action');
    a.dispose();
    b.dispose();
  });

  test('avisos de alta y baja y disposer que no borra un reemplazo', () => {
    let notices = 0;
    const stop = subscribeCommands(() => {
      notices += 1;
    });
    cleanups.push(stop);
    const first = testCommand('test:registry-replace');
    const second = registerCommand({
      id: 'test:registry-replace',
      title: 'Reemplazo',
      run: () => {},
    });
    cleanups.push(second);
    expect(getCommand('test:registry-replace')?.title).toBe('Reemplazo');
    first.dispose();
    expect(getCommand('test:registry-replace')?.title).toBe('Reemplazo');
    expect(unregisterCommand('test:registry-replace')).toBe(true);
    expect(getCommand('test:registry-replace')).toBeUndefined();
    expect(notices).toBeGreaterThanOrEqual(3);
  });

  test('acepta label y description como alias y rechaza comandos inválidos', () => {
    const dispose = registerCommand({
      id: 'test:registry-alias',
      label: 'Modo presentación',
      description: 'Tapa nombres y mensajes',
      keywords: ['presentacion'],
      run: () => {},
    });
    cleanups.push(dispose);
    expect(getCommand('test:registry-alias')?.title).toBe('Modo presentación');
    expect(getCommand('test:registry-alias')?.subtitle).toBe('Tapa nombres y mensajes');
    expect(() => registerCommand({ id: '', title: 'Sin id', run: () => {} })).toThrow();
    expect(() => registerCommand({ id: 'sin-titulo', title: '   ', run: () => {} })).toThrow();
    expect(() =>
      registerCommand({ id: 'sin-run', title: 'Sin acción', run: null as never }),
    ).toThrow();
    unregisterCommand('test:registry-alias');
  });
});

describe('acciones actuales de la paleta', () => {
  const chat: Chat = {
    jid: '5215550001111@s.whatsapp.net',
    name: 'Ana',
    kind: 'direct',
    last: null,
    unread: 2,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
  };

  function setup(overrides: Partial<BuiltinCommandDeps> = {}) {
    const calls: string[] = [];
    const conversation = { jid: chat.jid, name: chat.name, kind: chat.kind as 'direct' };
    const deps: BuiltinCommandDeps = {
      navigate: (section) => {
        calls.push(`navigate:${section}`);
      },
      openSettingsCategory: (id) => {
        calls.push(`setting:${id}`);
      },
      applyTheme: (theme) => {
        calls.push(`theme:${theme}`);
      },
      lockApp: () => {
        calls.push('lock');
      },
      canLock: () => true,
      openChat: (target) => {
        calls.push(`chat:${target.jid}`);
      },
      currentConversation: () => conversation,
      markOpenChatRead: (open) => {
        calls.push(`read:${open.jid}`);
      },
      settingsCategories: [
        { id: 'appearance', label: 'Apariencia', hint: 'Colores, fondo y texto' },
        { id: 'privacy', label: 'Privacidad', hint: 'PIN y bloqueo automático' },
      ],
      ...overrides,
    };
    const dispose = registerBuiltinCommands(deps);
    cleanups.push(dispose);
    return { calls, deps, dispose, conversation };
  }

  test('deja secciones, categorías de Ajustes y acciones en el registro', () => {
    setup();
    const commands = listCommands();
    const ids = commands.map((command) => command.id);
    for (const id of [
      'section:chats',
      'section:archived',
      'section:channels',
      'section:communities',
      'section:calls',
      'section:status',
      'section:media',
      'section:starred',
      'section:profile',
      'section:settings',
      'setting:appearance',
      'setting:privacy',
      'action:lock-app',
      'action:theme-light',
      'action:theme-dark',
      'action:mark-open-read',
    ]) {
      expect(ids).toContain(id);
    }
    const sections = commands.filter((command) => command.group === 'section');
    const settings = commands.filter((command) => command.group === 'setting');
    expect(sections.length).toBe(10);
    expect(settings.length).toBe(2);
  });

  test('cada acción ejecuta la función existente correspondiente', async () => {
    const { calls } = setup();
    const run = (id: string) => listCommands().find((command) => command.id === id)?.run();
    await run('section:chats');
    await run('section:archived');
    await run('setting:privacy');
    await run('action:lock-app');
    await run('action:theme-light');
    await run('action:theme-dark');
    await run('action:mark-open-read');
    expect(calls).toEqual([
      'navigate:chats',
      'navigate:archived',
      'setting:privacy',
      'lock',
      'theme:light',
      'theme:dark',
      `read:${chat.jid}`,
    ]);
  });

  test('oculta acciones no disponibles y no incluye envíos ni borrados', () => {
    setup({
      canLock: () => false,
      currentConversation: () => null,
      settingsCategories: [{ id: 'appearance', label: 'Apariencia' }],
    });
    const commands = listCommands();
    expect(commands.find((command) => command.id === 'action:lock-app')?.available?.()).toBe(false);
    expect(commands.find((command) => command.id === 'action:mark-open-read')?.available?.()).toBe(
      false,
    );
    const searchable = buildSearchIndex(commands, []);
    expect(searchCommands(searchable, 'bloquear').map((result) => result.command?.id)).not.toContain(
      'action:lock-app',
    );
    expect(
      searchCommands(searchable, 'marcar como leido').map((result) => result.command?.id),
    ).not.toContain('action:mark-open-read');
    for (const command of commands) {
      const text = `${command.title} ${command.subtitle ?? ''} ${command.keywords?.join(' ') ?? ''}`.toLowerCase();
      expect(text).not.toMatch(/\b(enviar|eliminar|borrar)\b/);
    }
  });

  test('el disposer quita solo lo que registró', () => {
    const { dispose } = setup();
    const extra = testCommand('test:extra-builtins');
    dispose();
    const ids = listCommands().map((command) => command.id);
    expect(ids).not.toContain('section:chats');
    expect(ids).not.toContain('action:theme-dark');
    expect(ids).toContain('test:extra-builtins');
    expect(getCommand('test:extra-builtins')).toBeDefined();
    extra.dispose();
  });
});
