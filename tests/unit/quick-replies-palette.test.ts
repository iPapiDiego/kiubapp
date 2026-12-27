import { afterEach, describe, expect, test } from 'bun:test';
import { registerBuiltinCommands, type BuiltinCommandDeps } from '../../src/scripts/command-builtins';
import { buildSearchIndex, searchCommands } from '../../src/scripts/command-search';
import { getCommand, listCommands } from '../../src/scripts/command-registry';

const cleanups: Array<() => void> = [];

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()!();
});

function setup(overrides: Partial<BuiltinCommandDeps> = {}) {
  const calls: string[] = [];
  const deps: BuiltinCommandDeps = {
    navigate: (section) => { calls.push(`navigate:${section}`); },
    openSettingsCategory: (id) => { calls.push(`setting:${id}`); },
    applyTheme: (theme) => { calls.push(`theme:${theme}`); },
    lockApp: () => { calls.push('lock'); },
    canLock: () => true,
    openChat: () => {},
    currentConversation: () => null,
    markOpenChatRead: () => {},
    settingsCategories: [{ id: 'chats', label: 'Chats', hint: 'Envío' }],
    ...overrides,
  };
  const dispose = registerBuiltinCommands(deps);
  cleanups.push(dispose);
  return { calls, deps };
}

describe('paleta: acción Frases rápidas', () => {
  test('existe, se encuentra buscando y abre Ajustes en Frases rápidas', async () => {
    const { calls } = setup({ openQuickReplies: () => { calls.push('quick-replies'); } });
    const command = getCommand('action:quick-replies');
    expect(command?.title).toBe('Frases rápidas');
    expect(command?.subtitle).toBe('Ajustes');
    expect(command?.group).toBe('action');
    await command?.run();
    expect(calls).toEqual(['quick-replies']);
    const index = buildSearchIndex(listCommands(), []);
    expect(searchCommands(index, 'frases rapidas').map((result) => result.command?.id))
      .toContain('action:quick-replies');
  });

  test('sin acción específica cae en Ajustes > Chats', async () => {
    const { calls } = setup();
    await getCommand('action:quick-replies')?.run();
    expect(calls).toEqual(['setting:chats']);
  });
});
