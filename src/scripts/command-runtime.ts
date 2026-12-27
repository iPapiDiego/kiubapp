import { detectPlatform, isTauriRuntime } from '../lib/platform';
import { waMarkRead } from '../lib/tauri/wa';
import type { Chat } from '../types/wa';
import { runChatAction } from './chat-actions';
import { findContacts } from './contact-search';
import {
  registerBuiltinCommands,
  SETTINGS_COMMAND_CATEGORIES,
  type SettingsCategoryCommand,
} from './command-builtins';
import type { CommandPaletteDeps } from './command-palette.svelte';
import { getChatsStore } from './chats-store.svelte';
import { currentConversation } from './conversation-bus';

function navigate(section: string): void {
  window.dispatchEvent(new CustomEvent('shell-navigate', { detail: { section } }));
}

function readSettingsCategories(): SettingsCategoryCommand[] {
  const buttons = [...document.querySelectorAll<HTMLElement>('[data-settings-category]')];
  const entries: SettingsCategoryCommand[] = [];
  for (const button of buttons) {
    const id = button.dataset.settingsCategory?.trim();
    if (!id) continue;
    const label =
      button.querySelector<HTMLElement>('.font-title')?.textContent?.trim() ??
      button.textContent?.trim() ??
      '';
    if (!label) continue;
    const hint =
      button.querySelector<HTMLElement>('.settings-category-hint')?.textContent?.trim() ?? '';
    entries.push({ id, label, hint });
  }
  return entries.length > 0 ? entries : [...SETTINGS_COMMAND_CATEGORIES];
}

function openSettingsCategory(id: string): void {
  navigate('settings');
  document.querySelector<HTMLButtonElement>(`[data-settings-category="${id}"]`)?.click();
}

function openQuickReplies(): void {
  openSettingsCategory('chats');
  const reveal = (): void => {
    const card = document.getElementById('quick-replies-card');
    if (!card) return;
    card.scrollIntoView?.({ block: 'start' });
    document.getElementById('quick-reply-shortcut')?.focus({ preventScroll: true });
  };
  queueMicrotask(reveal);
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reveal);
}

function applyTheme(theme: 'light' | 'dark'): void {
  const button = document.querySelector<HTMLButtonElement>(`[data-theme-option="${theme}"]`);
  if (button) {
    button.click();
    return;
  }
  try {
    window.localStorage.setItem('theme', theme);
  } catch {
    // Sin almacenamiento local el tema cambia igualmente en esta sesión.
  }
  window.dispatchEvent(new CustomEvent('wa-theme-preference', { detail: theme }));
}

function themeAvailable(theme: 'light' | 'dark'): boolean {
  return Boolean(document.querySelector(`[data-theme-option="${theme}"]`));
}

function lockButton(): HTMLButtonElement | null {
  return document.getElementById('lock-now') as HTMLButtonElement | null;
}

function canLock(): boolean {
  const button = lockButton();
  return Boolean(button && !button.disabled);
}

function lockApp(): void {
  const button = lockButton();
  if (button && !button.disabled) button.click();
}

function openChat(chat: Chat): void {
  window.dispatchEvent(
    new CustomEvent('wa-chat-open', { detail: { chatJid: chat.jid, name: chat.name } }),
  );
}

async function markOpenChatRead(open: { jid: string }): Promise<void> {
  if (isTauriRuntime()) {
    await waMarkRead(open.jid);
    return;
  }
  const store = getChatsStore(false);
  await runChatAction({
    jid: open.jid,
    action: 'mark_read',
    durationS: null,
    find: store.findChat,
    send: null,
  });
}

/** Dependencias reales de la paleta: listas cargadas, sección y apertura de chats. */
export function createRuntimePaletteDeps(): Omit<CommandPaletteDeps, 'getDialog' | 'getInput'> {
  const native = isTauriRuntime();
  const store = getChatsStore(native);
  return {
    store,
    platform: detectPlatform(),
    document,
    openChat,
    findContacts: (text: string) => findContacts(text, native),
  };
}

/** Da de alta las acciones actuales en el registro de la paleta. */
export function registerRuntimeCommands(): () => void {
  return registerBuiltinCommands({
    navigate,
    openSettingsCategory,
    openQuickReplies,
    applyTheme,
    lockApp,
    canLock,
    openChat,
    currentConversation,
    markOpenChatRead,
    settingsCategories: readSettingsCategories(),
    themeAvailable,
  });
}
