import { SVELTE_CLIENT, dataUrl, moduleUrl, url } from './composer-harness-core';

export interface ComposerModules {
  editing: {
    createComposerEditing(options: Record<string, unknown>): {
      readonly saving: boolean;
      saveEdit(): Promise<void>;
    };
    watchDraftRestore(options: Record<string, unknown>): void;
  };
  presence: {
    createComposerPresence(options: Record<string, unknown>): {
      readonly shownReply: unknown;
      readonly shownFiles: unknown;
      markSent(): void;
      appear(node: Element): { duration: number; css(t: number): string };
      vanish(node: Element): { duration: number; css?: (t: number) => string };
      pop(node: Element): { duration: number; css(t: number): string };
    };
  };
  input: {
    autosizeTextarea(area: unknown): void;
    createComposerInput(options: Record<string, unknown>): {
      handleInput(): void;
      handleKey(event: KeyboardEvent): void;
      insertTextAtCaret(value: string): void;
    };
  };
  send: {
    createComposerSend(options: Record<string, unknown>): {
      submit(): void;
      sendTray(): Promise<void>;
    };
  };
  menus: {
    createComposerMenus(options: Record<string, unknown>): {
      emojiOpen: boolean;
      mediaOpen: boolean;
      readonly mediaBusy: boolean;
      readonly richOpen: string | null;
      readonly richChatJid: string;
      readonly richReplyId: string | null;
      readonly richToken: number;
      toggleEmoji(): void;
      toggleMedia(): void;
      toggleSticker(): void;
      openMedia(): void;
      openRich(kind: string): void;
      closeRich(): void;
      closeEmoji(): void;
      closeMedia(): void;
      closeAll(): void;
      pickKind(kind: string): Promise<void>;
      pickMenu(kind: string): Promise<void>;
      setWatching(active: boolean): void;
      dispose(): void;
    };
  };
  focus: {
    watchVoiceFocus(options: Record<string, unknown>): void;
  };
}

export const editingUrl = (): string => moduleUrl(
  'src/scripts/composer-editing.svelte.ts',
  'composer-editing.svelte.js',
  { 'svelte': SVELTE_CLIENT, './action-rules': url('src/scripts/action-rules.ts') },
);
export const presenceUrl = (): string => moduleUrl(
  'src/scripts/composer-presence.svelte.ts',
  'composer-presence.svelte.js',
);
export const inputUrl = (): string => moduleUrl(
  'src/scripts/composer-input.ts',
  'composer-input.js',
  { 'svelte': SVELTE_CLIENT },
);
export const sendUrl = (): string => moduleUrl(
  'src/scripts/composer-send.ts',
  'composer-send.js',
  { 'svelte': SVELTE_CLIENT },
);
export const menusUrl = (): string => moduleUrl(
  'src/scripts/composer-menus.svelte.ts',
  'composer-menus.svelte.js',
);
export const focusUrl = (): string => moduleUrl(
  'src/scripts/composer-focus.svelte.ts',
  'composer-focus.svelte.js',
  { 'svelte': SVELTE_CLIENT },
);
const quickRepliesRepoStub = dataUrl(`
export function createQuickReplyRepository() {
  let items = [];
  let seq = 0;
  return {
    async list() { return items; },
    async save(params) {
      const id = params.id ?? 'demo-' + (++seq);
      const item = { id, shortcut: params.shortcut, text: params.text };
      const index = items.findIndex((entry) => entry.id === id);
      if (index >= 0) items = items.map((entry, position) => position === index ? item : entry);
      else items = [...items, item];
      return item;
    },
    async remove(id) { items = items.filter((entry) => entry.id !== id); },
    async order() {},
  };
}`);
export const quickComposerUrl = (): string => moduleUrl(
  'src/scripts/quick-replies-composer.svelte.ts',
  'quick-replies-composer.svelte.js',
  {
    './conversation-bus': url('src/scripts/conversation-bus.ts'),
    './quick-replies': url('src/scripts/quick-replies.ts'),
    './quick-replies-repository': quickRepliesRepoStub,
    './quick-replies-store': url('src/scripts/quick-replies-store.ts'),
  },
);

let modulesPromise: Promise<ComposerModules> | null = null;

export function loadComposerModules(): Promise<ComposerModules> {
  modulesPromise ??= (async () => {
    const [editing, presence, input, send, menus, focus] = await Promise.all([
      import(editingUrl()),
      import(presenceUrl()),
      import(inputUrl()),
      import(sendUrl()),
      import(menusUrl()),
      import(focusUrl()),
    ]) as [
      ComposerModules['editing'], ComposerModules['presence'], ComposerModules['input'],
      ComposerModules['send'], ComposerModules['menus'], ComposerModules['focus'],
    ];
    return { editing, presence, input, send, menus, focus };
  })();
  return modulesPromise;
}
