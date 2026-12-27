import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { detectPlatform, isTauriRuntime } from '../lib/platform';
import { showPanel } from '../lib/tauri/shell';
import { lockStatus } from '../lib/tauri/lock';
import type { LockStatus, PanelChanged } from '../types';
import { setupPinPads } from './pin';
import { shortcutSection } from './shortcuts';
import { handlePaletteShortcut } from './command-palette-trigger';
import { setupSettings, updateSettings } from './settings';
import { setupLockScreen, updateLockScreen } from './lock-screen';
import { LOCK_STATUS_TIMEOUT_MS, lockCheckOutcome } from './lock-state';
import { railSection, sectionView } from './sections';
import { canShowData } from './data-state';
import { chatPanelView, onChatPanelViewChange, setChatPanelView } from './conversation-bus';
import { chatRouteSection } from './chats-logic';
import { followRailTotal } from './rail-totals';
import { getChatsStore } from './chats-store.svelte';
import { installNativeMenuGuard } from './context-menu';
import { bounce, glide, sectionEnter } from './list-motion';
import { onSaverChange, startBackgroundSaver } from './background-saver';
import { waFreeMemory } from '../lib/tauri/wa';

const native = isTauriRuntime();
const rail = document.querySelector<HTMLElement>('#nav-rail')!;
const panel = document.querySelector<HTMLElement>('#settings-panel')!;
const content = document.querySelector<HTMLElement>('#shell-content-area');
const chatsView = document.querySelector<HTMLElement>('#chats-view');
const chatsPane = document.querySelector<HTMLElement>('#chats-pane');
const channelsPane = document.querySelector<HTMLElement>('#channels-pane');
const communitiesPane = document.querySelector<HTMLElement>('#communities-pane');
const galleryView = document.querySelector<HTMLElement>('#gallery-view');
const starredView = document.querySelector<HTMLElement>('#starred-view');
const profileView = document.querySelector<HTMLElement>('#profile-view');
const callsView = document.querySelector<HTMLElement>('#calls-view');
const statusView = document.querySelector<HTMLElement>('#status-view');
const comingSoon = document.querySelector<HTMLElement>('#coming-soon');
const comingSoonTitle = document.querySelector<HTMLElement>('#coming-soon-title');
const appShell = document.querySelector<HTMLElement>('#app-shell');
let currentSection = 'chats';
let locked = true;
let lockRevision = 0;
let visiblePanel = 'whatsapp';
let navigationRequest = 0;
let statusTimer: ReturnType<typeof setTimeout> | undefined;
/** Sección pintada con datos a la vista; null bloqueada o sin sesión (no se anima). */
let shownSection: string | null = null;
let railReadyAt = 0;
const sectionNodes = [chatsView, chatsPane, channelsPane, communitiesPane, galleryView,
  starredView, profileView, callsView, statusView, panel];
for (const node of sectionNodes) {
  node?.addEventListener('animationend', (event) => {
    if (event.target === node) node.classList.remove('motion-section-enter');
  });
}

/** Entrada corta de la vista a la que se navega; entre listas solo se mueve la columna. */
function animateSection(showSettings: boolean): void {
  const data = document.documentElement.dataset;
  const next = data.locked === 'false' && canShowData(data.waState)
    ? showSettings ? 'settings' : currentSection
    : null;
  const target = sectionEnter(shownSection, next);
  const previous = shownSection;
  shownSection = next;
  if (!target) return;
  for (const node of sectionNodes) node?.classList.remove('motion-section-enter');
  const lists: Record<string, HTMLElement | null> = {
    chats: chatsPane, channels: channelsPane, communities: communitiesPane,
  };
  const views: Record<string, HTMLElement | null> = {
    settings: panel, media: galleryView, starred: starredView, profile: profileView,
    calls: callsView, status: statusView,
  };
  const node = target in lists
    ? previous && previous in lists ? lists[target] : chatsView
    : views[target];
  node?.classList.add('motion-section-enter');
}

if (appShell) appShell.inert = true;

/** Muestra solo la vista de la sección activa cuando hay datos visibles y la app está desbloqueada. */
function syncSectionViews(): void {
  const data = document.documentElement.dataset;
  const visible = data.locked === 'false' && canShowData(data.waState);
  const messaging = currentSection === 'chats' || currentSection === 'channels' || currentSection === 'communities';
  if (chatsView) chatsView.hidden = !visible || !messaging;
  if (chatsPane) chatsPane.hidden = currentSection !== 'chats';
  if (channelsPane) channelsPane.hidden = currentSection !== 'channels';
  if (communitiesPane) communitiesPane.hidden = currentSection !== 'communities';
  if (galleryView) galleryView.hidden = !visible || currentSection !== 'media';
  if (starredView) starredView.hidden = !visible || currentSection !== 'starred';
  if (profileView) profileView.hidden = !visible || currentSection !== 'profile';
  if (callsView) callsView.hidden = !visible || currentSection !== 'calls';
  if (statusView) statusView.hidden = !visible || currentSection !== 'status';
}

function railUsable(): boolean {
  const data = document.documentElement.dataset;
  return data.locked === 'false' && canShowData(data.waState);
}

const railBadgeCounts = new Map<string, number>();

function paintRailBadge(badge: HTMLElement, count: number, usable: boolean): void {
  if (!usable) {
    badge.hidden = true;
    badge.textContent = '';
    return;
  }
  const before = badge.hidden ? 0 : Number.parseInt(badge.textContent ?? '', 10) || 0;
  badge.hidden = count === 0;
  badge.textContent = count > 99 ? '99+' : String(count);
  // Los primeros segundos con sesión son la carga inicial: no rebotan.
  if (count > before && performance.now() - railReadyAt > 2000) bounce(badge);
}

/** Desactiva secciones no usables y oculta contadores sin sesión o bloqueado. */
function syncRailAvailability(): void {
  const usable = railUsable();
  if (!usable) railReadyAt = Number.POSITIVE_INFINITY;
  else if (!Number.isFinite(railReadyAt) || railReadyAt === 0) railReadyAt = performance.now();
  rail.querySelectorAll<HTMLButtonElement>('[data-section]').forEach((button) => {
    const disabled = !usable && button.dataset.section !== 'settings';
    button.disabled = disabled;
    if (disabled) button.setAttribute('aria-disabled', 'true');
    else button.removeAttribute('aria-disabled');
  });
  rail.querySelectorAll<HTMLElement>('[id^="rail-"]').forEach((badge) => {
    paintRailBadge(badge, railBadgeCounts.get(badge.id) ?? 0, usable);
  });
}

function syncActiveRail(): void {
  const data = document.documentElement.dataset;
  const showSettings = data.locked === 'false' && visiblePanel === 'settings';
  const archived = currentSection === 'chats' && chatPanelView() === 'archived';
  const activeSection = railSection(currentSection);
  const usable = railUsable();
  const before = rail.querySelector<HTMLElement>('.rail-item[aria-current="page"]');
  document.querySelectorAll<HTMLButtonElement>('[data-section]').forEach((button) => {
    const section = button.dataset.section;
    const active = showSettings
      ? section === 'settings'
      : archived
        ? section === 'archived'
        : section === activeSection;
    if (active && (usable || section === 'settings')) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  const after = rail.querySelector<HTMLElement>('.rail-item[aria-current="page"]');
  // El perfil lleva su propio aro: no se le pone doble.
  if (before && after && before !== after && after.dataset.section !== 'profile') {
    glide(rail, before, after);
  }
}

function renderPanel(value: string): void {
  visiblePanel = value;
  const data = document.documentElement.dataset;
  const unlocked = data.locked === 'false';
  const view = sectionView(currentSection);
  const dataVisible = unlocked && canShowData(data.waState);
  const showSettings = unlocked && value === 'settings';
  const showComingSoon = !showSettings && view.kind === 'coming-soon' && dataVisible;
  const showContent = unlocked && !showSettings && (view.kind === 'content' || !dataVisible);
  panel.hidden = !showSettings;
  if (content) content.hidden = !showContent;
  syncSectionViews();
  animateSection(showSettings);
  if (showComingSoon && comingSoonTitle && view.label) {
    comingSoonTitle.textContent = view.label;
  }
  if (comingSoon) comingSoon.hidden = !showComingSoon;
  syncRailAvailability();
  syncActiveRail();
  window.dispatchEvent(
    new CustomEvent('shell-view-changed', {
      detail: { section: currentSection, panel: visiblePanel },
    }),
  );
}

function updateRailBadge(event: Event, badgeId: string): void {
  const raw = Number((event as CustomEvent<number>).detail);
  const count = Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
  railBadgeCounts.set(badgeId, count);
  const badge = document.querySelector<HTMLElement>(`#${badgeId}`);
  if (!badge) return;
  paintRailBadge(badge, count, railUsable());
}


function applyLockStatus(status: LockStatus): void {
  lockRevision += 1;
  locked = status.locked;
  document.documentElement.dataset.locked = String(status.locked);
  updateSettings(status);
  updateLockScreen(status);
  window.dispatchEvent(new CustomEvent('shell-lock-changed', { detail: status }));
}

function setUnlockMessage(text: string): void {
  const message = document.querySelector<HTMLElement>('#unlock-message');
  if (message) message.textContent = text;
}

function enforceFailClosedLock(): void {
  if (lockCheckOutcome(null, true) === 'unlocked') return;
  locked = true;
  document.documentElement.dataset.locked = 'true';
  const screen = document.querySelector<HTMLElement>('#lock-screen');
  if (screen) screen.hidden = false;
  if (appShell) appShell.inert = true;
}

function startInitialLockCheck(): void {
  const revision = lockRevision;
  statusTimer = setTimeout(() => {
    statusTimer = undefined;
    if (revision === lockRevision) enforceFailClosedLock();
  }, LOCK_STATUS_TIMEOUT_MS);
  void lockStatus()
    .then((status) => {
      if (statusTimer) clearTimeout(statusTimer);
      statusTimer = undefined;
      if (revision === lockRevision) applyLockStatus(status);
    })
    .catch(() => {
      if (statusTimer) clearTimeout(statusTimer);
      statusTimer = undefined;
      if (revision !== lockRevision) return;
      enforceFailClosedLock();
      setUnlockMessage('No se pudo comprobar el estado de bloqueo.');
    });
}

async function navigate(section: string, keepPanel = false): Promise<void> {
  if (locked) return;
  const request = ++navigationRequest;
  const message = document.querySelector<HTMLElement>('#navigation-message');
  if (message) message.textContent = '';
  const targetSection = section === 'archived' ? 'chats' : section;
  if (!railUsable() && targetSection !== 'settings') return;
  const view = sectionView(targetSection);
  const target: 'whatsapp' | 'settings' = view.kind === 'settings' ? 'settings' : 'whatsapp';
  if (native && visiblePanel !== target) {
    try {
      await showPanel(target);
    } catch {
      // La vista local cambia igualmente aunque falle el panel nativo.
    }
  }
  if (request !== navigationRequest) return;
  if (view.kind === 'settings') {
    renderPanel('settings');
  } else {
    currentSection = targetSection;
    if (section === 'archived') setChatPanelView('archived');
    else if (targetSection === 'chats' && !keepPanel) setChatPanelView('list');
    renderPanel('whatsapp');
  }
}

async function openChatFromAnywhere(jid: string, name?: string): Promise<void> {
  if (!jid || locked || !railUsable()) return;
  const store = getChatsStore(native);
  await store.whenReady();
  if (locked) return;
  const chat = store.findChat(jid);
  const section = chatRouteSection(chat, jid);
  await navigate(section);
  window.dispatchEvent(new CustomEvent('shell-open-chat', { detail: { chatJid: jid, section, name } }));
}

installNativeMenuGuard();
setupPinPads();
setupSettings(native, applyLockStatus);
setupLockScreen(native, applyLockStatus);
if (native && detectPlatform() === 'macos') {
  document.documentElement.classList.add('platform-macos');
  document.querySelector('.mac-title-space')?.classList.remove('hidden');
}
followRailTotal('chats-unread-total', (event) => updateRailBadge(event, 'rail-unread'));
followRailTotal('channels-unread-total', (event) =>
  updateRailBadge(event, 'rail-channels-count'),
);
followRailTotal('communities-unread-total', (event) =>
  updateRailBadge(event, 'rail-communities-count'),
);
followRailTotal('chats-archived-total', (event) =>
  updateRailBadge(event, 'rail-archived-count'),
);
onChatPanelViewChange(syncActiveRail);
window.addEventListener('wa-state-change', () => renderPanel(visiblePanel));
window.addEventListener('shell-lock-changed', () => renderPanel(visiblePanel));
window.addEventListener('shell-navigate', (event) => {
  const detail = (event as CustomEvent<{ section?: string; keepPanel?: boolean }>).detail;
  if (typeof detail?.section === 'string') void navigate(detail.section, detail.keepPanel === true);
});
window.addEventListener('wa-chat-open', (event) => {
  const detail = (event as CustomEvent<{ chatJid?: string; name?: string }>).detail;
  if (typeof detail?.chatJid === 'string') void openChatFromAnywhere(detail.chatJid, detail.name);
});
rail.addEventListener('click', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-section]');
  if (button?.dataset.section) void navigate(button.dataset.section);
});
rail.addEventListener('keydown', (event) => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const buttons = [...rail.querySelectorAll<HTMLButtonElement>('[data-section]:not(:disabled)')];
  const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
  if (index < 0) return;
  event.preventDefault();
  buttons[(index + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length].focus();
});
document.addEventListener('keydown', (event) => {
  if (locked || document.querySelector<HTMLDialogElement>('#pin-dialog')?.open) return;
  if (handlePaletteShortcut(event, detectPlatform())) return;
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
      if (statusTimer) clearTimeout(statusTimer);
      listeners.forEach((unlisten) => unlisten());
    },
    { once: true },
  );
  void Promise.all([
    listen<PanelChanged>('panel-changed', ({ payload }) => renderPanel(payload.panel)),
    listen<LockStatus>('app-lock-changed', ({ payload }) => applyLockStatus(payload)),
  ])
    .then((fns) => fns.forEach(addListener))
    .catch(() => {});
  startInitialLockCheck();
  // En ahorro el sidecar también devuelve al sistema la memoria que no usa.
  onSaverChange((saving) => { if (saving) void waFreeMemory().catch(() => {}); });
  startBackgroundSaver();
} else {
  applyLockStatus({
    enabled: false,
    locked: false,
    timeoutMinutes: 5,
    retryAfterSeconds: 0,
  });
}
