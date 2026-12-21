import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { detectPlatform, isTauriRuntime } from '../lib/platform';
import { showPanel, whatsappNavigate } from '../lib/tauri/shell';
import { lockStatus } from '../lib/tauri/lock';
import type { LockStatus, PanelChanged, WhatsAppSection } from '../types';
import { setupPinPads } from './pin';
import { shortcutSection } from './shortcuts';
import { setupSettings, updateSettings } from './settings';
import { setupLockScreen, updateLockScreen } from './lock-screen';

const native = isTauriRuntime();
const rail = document.querySelector<HTMLElement>('#nav-rail')!;
const panel = document.querySelector<HTMLElement>('#settings-panel')!;
const content = document.querySelector<HTMLElement>('#shell-content-area');
let currentSection = 'chats';
let locked = false;
let visiblePanel = 'whatsapp';
let navigationRequest = 0;

function renderPanel(value: string): void {
  visiblePanel = value;
  panel.hidden = value !== 'settings';
  if (content) content.hidden = value === 'settings';
  document.querySelectorAll<HTMLButtonElement>('[data-section]').forEach((button) => {
    const active =
      value === 'settings'
        ? button.dataset.section === 'settings'
        : button.dataset.section === currentSection;
    button.classList.toggle('bg-primary', active);
    button.classList.toggle('text-on-primary', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
}
function renderLock(status: LockStatus): void {
  locked = status.locked;
  updateSettings(status);
  updateLockScreen(status);
}
async function navigate(section: string): Promise<void> {
  if (locked) return;
  const request = ++navigationRequest;
  try {
    const message = document.querySelector<HTMLElement>('#navigation-message');
    if (message) message.textContent = '';
    if (section === 'settings') {
      if (native) await showPanel('settings');
      if (request === navigationRequest) renderPanel('settings');
    } else {
      if (native) {
        if (visiblePanel !== 'whatsapp') await showPanel('whatsapp');
        await whatsappNavigate(section as WhatsAppSection);
      }
      if (request === navigationRequest) {
        currentSection = section;
        renderPanel('whatsapp');
      }
    }
  } catch {
    const message = document.querySelector<HTMLElement>('#navigation-message');
    if (message) message.textContent = 'No se pudo abrir esta sección. Inténtalo de nuevo.';
  }
}
setupPinPads();
setupSettings(native, renderLock);
setupLockScreen(native, renderLock);
if (detectPlatform() === 'macos') {
  document.documentElement.classList.add('platform-macos');
  document.querySelector('.mac-title-space')?.classList.remove('hidden');
}
rail.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-section]');
  if (button?.dataset.section) void navigate(button.dataset.section);
});
rail.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const buttons = [...rail.querySelectorAll<HTMLButtonElement>('[data-section]')];
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
});
document.addEventListener('keydown', (event) => {
  if (locked || document.querySelector<HTMLDialogElement>('#pin-dialog')?.open) return;
  const section = shortcutSection(event, detectPlatform());
  if (section) {
    event.preventDefault();
    void navigate(section);
  }
});
if (native) {
  const listeners: UnlistenFn[] = [];
  let disposed = false;
  const addListener = (unlisten: UnlistenFn) => {
    if (disposed) unlisten();
    else listeners.push(unlisten);
  };
  window.addEventListener(
    'pagehide',
    () => {
      disposed = true;
      listeners.forEach((unlisten) => unlisten());
    },
    { once: true },
  );
  void Promise.all([
    listen<PanelChanged>('panel-changed', ({ payload }) => renderPanel(payload.panel)).then(
      addListener,
    ),
    listen<LockStatus>('app-lock-changed', ({ payload }) => renderLock(payload)).then(addListener),
  ])
    .then(() => lockStatus())
    .then(renderLock)
    .catch(() => {
      const message = document.querySelector<HTMLElement>('#lock-settings-message');
      if (message) message.textContent = 'No se pudo consultar el estado de bloqueo.';
    });
}
