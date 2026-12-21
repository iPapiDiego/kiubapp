import type { AppPlatform } from '../types';
import type { WhatsAppSection } from '../types/shell';
const sections: WhatsAppSection[] = [
  'chats',
  'calls',
  'status',
  'channels',
  'communities',
  'media',
  'archived',
  'starred',
];
/** Resolve native navigation shortcuts without intercepting other modifiers. */
export function shortcutSection(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  platform: AppPlatform,
): WhatsAppSection | 'settings' | null {
  if (
    !(platform === 'macos' ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) ||
    event.altKey ||
    event.shiftKey
  )
    return null;
  if (event.key === ',') return 'settings';
  return sections[Number(event.key) - 1] ?? null;
}
