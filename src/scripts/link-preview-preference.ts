/** Preferencia local: activada por defecto. */
export const LINK_PREVIEW_KEY = 'link-preview';
export const LINK_PREVIEW_NOTICE_KEY = 'link-preview-notice';
export const LINK_PREVIEW_EVENT = 'wa-link-preview-preference';
export function readLinkPreviewPreference(): boolean {
  try { return localStorage.getItem(LINK_PREVIEW_KEY) !== 'off'; } catch { return true; }
}
export function writeLinkPreviewPreference(enabled: boolean): void {
  try { localStorage.setItem(LINK_PREVIEW_KEY, enabled ? 'on' : 'off'); } catch { /* La preferencia queda en esta sesión. */ }
  window.dispatchEvent(new CustomEvent(LINK_PREVIEW_EVENT, { detail: enabled }));
}
export function takeLinkPreviewNotice(): boolean {
  try { if (localStorage.getItem(LINK_PREVIEW_NOTICE_KEY)) return false; localStorage.setItem(LINK_PREVIEW_NOTICE_KEY, 'seen'); } catch { /* Mostrar el aviso si no se puede guardar. */ }
  return true;
}
