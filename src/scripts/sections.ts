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
  | 'settings';

export const sectionLabels: Record<ShellSection, string> = {
  chats: 'Chats',
  calls: 'Llamadas',
  status: 'Estados',
  channels: 'Canales',
  communities: 'Comunidades',
  media: 'Multimedia',
  archived: 'Archivados',
  starred: 'Destacados',
  profile: 'Perfil',
  settings: 'Ajustes',
};

export type SectionKind = 'content' | 'coming-soon' | 'settings';

export interface SectionView {
  kind: SectionKind;
  label: string | null;
}

/** Resuelve qué vista local mostrar para cada sección de la barra lateral. */
export function sectionView(section: string): SectionView {
  if (section === 'chats') return { kind: 'content', label: sectionLabels.chats };
  if (section === 'settings') return { kind: 'settings', label: sectionLabels.settings };
  if (Object.hasOwn(sectionLabels, section)) {
    return { kind: 'coming-soon', label: sectionLabels[section as ShellSection] };
  }
  return { kind: 'content', label: null };
}
