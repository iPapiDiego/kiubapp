/** Secciones locales del shell en esta rama (sin WhatsApp Web). */
export type ShellSection =
  | 'chats'
  | 'calls'
  | 'status'
  | 'channels'
  | 'communities'
  | 'media'
  | 'archived'
  | 'starred'
  | 'profile'
  | 'whatsapp-settings'
  | 'settings';

export const sectionLabels: Record<ShellSection, string> = {
  chats: 'Chats',
  calls: 'Llamadas',
  status: 'Estados',
  channels: 'Canales',
  communities: 'Comunidades',
  media: 'Galería',
  archived: 'Archivados',
  starred: 'Destacados',
  profile: 'Perfil',
  'whatsapp-settings': 'Ajustes de WhatsApp',
  settings: 'Ajustes',
};

export type SectionKind = 'content' | 'coming-soon' | 'settings';

export interface SectionView {
  kind: SectionKind;
  label: string | null;
}

/** Sección de la barra lateral que representa una vista (Comunidades y Canales cuelgan de Chats). */
export function railSection(section: string): string {
  return section === 'communities' || section === 'channels' ? 'chats' : section;
}

/** Resuelve qué vista local mostrar para cada sección de la barra lateral. */
export function sectionView(section: string): SectionView {
  if (section === 'chats') return { kind: 'content', label: sectionLabels.chats };
  if (
    section === 'media' ||
    section === 'starred' ||
    section === 'profile' ||
    section === 'calls' ||
    section === 'status' ||
    section === 'communities'
  ) {
    return { kind: 'content', label: sectionLabels[section] };
  }
  if (section === 'settings') return { kind: 'settings', label: sectionLabels.settings };
  if (Object.hasOwn(sectionLabels, section)) {
    return { kind: 'coming-soon', label: sectionLabels[section as ShellSection] };
  }
  return { kind: 'content', label: null };
}
