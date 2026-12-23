import { isTauriRuntime } from '../lib/platform';
import { waOpenLink } from '../lib/tauri/wa';
import { safeHref } from './rich-text';

/** Abre enlaces http(s) en el navegador del sistema; nunca esquemas peligrosos. */
export async function openRichLink(url: string): Promise<void> {
  const href = safeHref(url);
  if (!href) return;
  if (isTauriRuntime()) {
    await waOpenLink(href).catch(() => {});
    return;
  }
  window.open(href, '_blank', 'noopener,noreferrer');
}
