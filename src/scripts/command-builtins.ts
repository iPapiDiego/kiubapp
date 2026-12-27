import type { IconName } from '../lib/icons';
import type { Chat } from '../types/wa';
import { currentConversation, openBeside, type ChatSelection } from './conversation-bus';
import { registerCommand, type PaletteCommand } from './command-registry';
import { sectionLabels, type ShellSection } from './sections';
import { SPLIT_ENABLED } from './split-flags';

export interface SettingsCategoryCommand {
  id: string;
  label: string;
  hint?: string;
}

/** Categorías de Ajustes si el DOM todavía no las ofrece. */
export const SETTINGS_COMMAND_CATEGORIES: readonly SettingsCategoryCommand[] = [
  { id: 'appearance', label: 'Apariencia', hint: 'Colores, fondo y texto' },
  { id: 'privacy', label: 'Privacidad', hint: 'PIN y bloqueo automático' },
  { id: 'notifications', label: 'Notificaciones', hint: 'Avisos y sonido' },
  { id: 'storage', label: 'Almacenamiento', hint: 'Caché y datos locales' },
  { id: 'shortcuts', label: 'Atajos de teclado', hint: 'Navegación rápida' },
  { id: 'about', label: 'Acerca de', hint: 'Versión de la app' },
];

const SECTION_COMMANDS: readonly {
  id: ShellSection;
  icon: IconName;
  keywords: readonly string[];
}[] = [
  { id: 'chats', icon: 'chat_bubble_fill', keywords: ['chats', 'conversaciones', 'mensajes', 'inicio'] },
  { id: 'archived', icon: 'archive', keywords: ['archivados', 'archivo'] },
  { id: 'channels', icon: 'campaign', keywords: ['canales'] },
  { id: 'communities', icon: 'groups', keywords: ['comunidades', 'grupos'] },
  { id: 'calls', icon: 'call', keywords: ['llamadas', 'telefono'] },
  { id: 'status', icon: 'donut_large', keywords: ['estados', 'historias'] },
  { id: 'media', icon: 'photo_library', keywords: ['galeria', 'fotos', 'imagenes', 'videos', 'multimedia'] },
  { id: 'starred', icon: 'star', keywords: ['destacados', 'favoritos'] },
  { id: 'profile', icon: 'person', keywords: ['perfil', 'cuenta'] },
  { id: 'settings', icon: 'settings', keywords: ['ajustes', 'configuracion', 'preferencias'] },
];

const CATEGORY_ICONS: Record<string, IconName> = {
  appearance: 'palette',
  privacy: 'lock',
  notifications: 'notifications',
  storage: 'storage',
  shortcuts: 'keyboard',
  about: 'info',
};

export interface BuiltinCommandDeps {
  /** Navega a una sección del shell. */
  navigate: (section: string) => void;
  /** Abre Ajustes en la categoría y, si se indica, lleva el foco a una sección. */
  openSettingsCategory: (id: string) => void;
  /** Abre Ajustes > Chats en Frases rápidas. */
  openQuickReplies?: () => void;
  /** Cambia el tema de la app al claro o al oscuro. */
  applyTheme: (theme: 'light' | 'dark') => void;
  /** Bloquea la app si el bloqueo con PIN está activo. */
  lockApp: () => void | Promise<void>;
  canLock: () => boolean;
  /** Abre un chat en su sección, también archivados y contactos. */
  openChat: (chat: Chat) => void | Promise<void>;
  currentConversation: () => ChatSelection | null;
  /** Marca como leído el chat abierto, sin enviar mensajes. */
  markOpenChatRead: (chat: ChatSelection) => void | Promise<void>;
  settingsCategories?: readonly SettingsCategoryCommand[];
  themeAvailable?: (theme: 'light' | 'dark') => boolean;
}

/**
 * Registra las acciones actuales de la paleta: secciones, categorías de Ajustes,
 * bloquear la app, tema claro/oscuro y marcar como leído el chat abierto.
 * Devuelve una función que las quita todas del registro.
 */
export function registerBuiltinCommands(deps: BuiltinCommandDeps): () => void {
  const disposers: Array<() => void> = [];
  const add = (command: PaletteCommand) => {
    disposers.push(registerCommand(command));
  };

  for (const section of SECTION_COMMANDS) {
    const label = sectionLabels[section.id];
    if (!label) continue;
    add({
      id: `section:${section.id}`,
      title: label,
      subtitle: 'Sección',
      group: 'section',
      icon: section.icon,
      keywords: section.keywords,
      run: () => deps.navigate(section.id),
    });
  }

  const categories = deps.settingsCategories ?? SETTINGS_COMMAND_CATEGORIES;
  for (const category of categories) {
    if (!category.id || !category.label) continue;
    add({
      id: `setting:${category.id}`,
      title: category.label,
      subtitle: 'Ajustes',
      group: 'setting',
      icon: CATEGORY_ICONS[category.id] ?? 'settings',
      keywords: [category.hint ?? '', 'ajustes', 'configuracion'],
      run: () => deps.openSettingsCategory(category.id),
    });
  }

  add({
    id: 'action:quick-replies',
    title: 'Frases rápidas',
    subtitle: 'Ajustes',
    group: 'action',
    icon: 'chat',
    keywords: ['frases rapidas', 'atajos', 'plantillas', 'respuestas rapidas', 'texto', 'ajustes'],
    run: () => {
      if (deps.openQuickReplies) deps.openQuickReplies();
      else deps.openSettingsCategory('chats');
    },
  });

  if (SPLIT_ENABLED) {
    add({
      id: 'action:open-beside',
      title: 'Abrir al lado',
      subtitle: 'Conversación',
      group: 'action',
      icon: 'chat',
      keywords: ['abrir al lado', 'lado a lado', 'dos chats', 'segundo panel', 'panel'],
      available: () => currentConversation() !== null,
      run: () => {
        const open = currentConversation();
        if (open) openBeside(open);
        return undefined;
      },
    });
  }

  add({
    id: 'action:lock-app',
    title: 'Bloquear la app',
    subtitle: 'Privacidad',
    group: 'action',
    icon: 'lock',
    keywords: ['bloquear', 'bloqueo', 'pin', 'seguridad', 'lock'],
    available: () => deps.canLock(),
    run: () => deps.lockApp(),
  });

  const themeAvailable = deps.themeAvailable ?? (() => true);
  add({
    id: 'action:theme-light',
    title: 'Tema claro',
    subtitle: 'Apariencia',
    group: 'action',
    icon: 'palette',
    keywords: ['tema claro', 'modo claro', 'claro', 'apariencia', 'colores', 'tema'],
    available: () => themeAvailable('light'),
    run: () => deps.applyTheme('light'),
  });
  add({
    id: 'action:theme-dark',
    title: 'Tema oscuro',
    subtitle: 'Apariencia',
    group: 'action',
    icon: 'palette',
    keywords: ['tema oscuro', 'modo oscuro', 'oscuro', 'noche', 'apariencia', 'colores', 'tema'],
    available: () => themeAvailable('dark'),
    run: () => deps.applyTheme('dark'),
  });

  add({
    id: 'action:mark-open-read',
    title: 'Marcar como leído el chat abierto',
    subtitle: 'Chat abierto',
    group: 'action',
    icon: 'done_all',
    keywords: ['marcar como leido', 'leido', 'visto', 'recibo', 'chat abierto', 'marcar'],
    available: () => deps.currentConversation() !== null,
    run: () => {
      const open = deps.currentConversation();
      if (open) return deps.markOpenChatRead(open);
      return undefined;
    },
  });

  return () => {
    for (const dispose of disposers.reverse()) dispose();
  };
}
