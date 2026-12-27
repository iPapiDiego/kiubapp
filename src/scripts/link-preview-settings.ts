import { LINK_PREVIEW_EVENT, readLinkPreviewPreference, writeLinkPreviewPreference } from './link-preview-preference';
export function setupLinkPreviewPreference(): void {
  const button = document.getElementById('link-preview-toggle');
  if (!button) return;
  const sync = () => button.setAttribute('aria-checked', String(readLinkPreviewPreference()));
  button.addEventListener('click', () => writeLinkPreviewPreference(!readLinkPreviewPreference()));
  window.addEventListener(LINK_PREVIEW_EVENT, sync);
  sync();
}
