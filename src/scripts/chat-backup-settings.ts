/** Bloque «Copia de seguridad» de Ajustes > Almacenamiento. */
import { waBackupRestore, waBackupSkip, waBackupStatus } from '../lib/tauri/chat-backup';
import { onWaStorage } from '../lib/tauri/wa-storage';
import { createChatBackup, type ChatBackupController } from './chat-backup';
import { readStorageLockState } from './storage-gate';

const byId = <T extends HTMLElement>(id: string): T | null =>
  document.getElementById(id) as T | null;

/** Conecta el bloque de copia de seguridad con la API nativa. */
export function setupChatBackupSettings(): void {
  const section = document.getElementById('settings-section-storage');
  if (!section) return;
  const summary = byId<HTMLElement>('chat-backup-summary');
  const button = byId<HTMLButtonElement>('chat-backup-restore');
  const message = byId<HTMLElement>('chat-backup-message');
  let focusReturn = false;
  const busyDisabled = new Map<
    HTMLButtonElement,
    { disabled: boolean; ariaBusy: string | null }
  >();

  const controller: ChatBackupController = createChatBackup({
    status: waBackupStatus,
    restore: waBackupRestore,
    skip: waBackupSkip,
    onChange: () => {
      render();
      scheduleFocusIfLost();
    },
  });

  function setSectionBusy(busy: boolean): void {
    const controls = Array.from(section!.querySelectorAll<HTMLButtonElement>('button'));
    if (busy) {
      for (const control of controls) {
        if (control === button) continue;
        if (!busyDisabled.has(control)) {
          busyDisabled.set(control, {
            disabled: control.disabled,
            ariaBusy: control.getAttribute('aria-busy'),
          });
        }
        control.disabled = true;
        control.setAttribute('aria-busy', 'true');
      }
      return;
    }
    for (const [control, previous] of busyDisabled) {
      control.disabled = previous.disabled;
      if (previous.ariaBusy === null) control.removeAttribute('aria-busy');
      else control.setAttribute('aria-busy', previous.ariaBusy);
    }
    busyDisabled.clear();
  }

  function render(): void {
    const view = controller.settings();
    if (summary) summary.textContent = view.summary;
    if (button) {
      button.textContent = view.restore.label;
      button.disabled = view.restore.disabled || !view.restore.visible;
      if (view.busy) button.setAttribute('aria-busy', 'true');
      else button.removeAttribute('aria-busy');
    }
    if (message) {
      message.textContent = view.message;
      message.classList.toggle('text-error', view.message.length > 0);
    }
    setSectionBusy(view.busy !== undefined && view.busy !== null);
  }

  function readLocked(): boolean {
    return readStorageLockState().locked;
  }

  function focusIsLost(): boolean {
    const active = document.activeElement;
    return !active || active === document.body;
  }

  /** El foco vuelve ya pintado el DOM y solo si se perdió, igual que Reintentar. */
  function scheduleFocusIfLost(): void {
    void Promise.resolve()
      .then(() => Promise.resolve())
      .then(() => {
        if (!focusReturn || !button || button.disabled || section!.hidden || readLocked()) return;
        if (!focusIsLost()) return;
        button.focus();
      });
  }

  function refresh(): void {
    if (readLocked()) return;
    void controller.refresh().then(
      () => {
        render();
        scheduleFocusIfLost();
      },
      () => {
        render();
        scheduleFocusIfLost();
      },
    );
  }

  function syncLock(): void {
    controller.setLocked(readLocked());
    render();
  }

  button?.addEventListener('click', () => {
    if (button.disabled) return;
    focusReturn = true;
    const action = controller.restore();
    render();
    scheduleFocusIfLost();
    void action.then(() => {
      render();
      scheduleFocusIfLost();
      refresh();
    });
  });

  window.addEventListener('shell-lock-changed', () => {
    syncLock();
    refresh();
    scheduleFocusIfLost();
  });
  document
    .querySelector('[data-settings-category="storage"]')
    ?.addEventListener('click', () => refresh());
  window.addEventListener('shell-view-changed', (event) => {
    const panel = (event as CustomEvent<{ panel?: string }>).detail?.panel;
    if (panel === 'settings' && !section.hidden && !readLocked()) refresh();
  });

  syncLock();
  refresh();
  void onWaStorage((state) => {
    controller.setStorage(state);
    render();
    refresh();
    scheduleFocusIfLost();
  }).catch(() => {});
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupChatBackupSettings, { once: true });
  } else {
    setupChatBackupSettings();
  }
}
