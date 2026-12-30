<script lang="ts">
  import type { StorageGateView } from '../../scripts/storage-gate';
  import type { WaStorageState } from '../../types/wa-storage';
  import {
    BACKUP_RESTORE_CONFIRMATION,
    BACKUP_SKIP_CONFIRMATION,
    createChatBackup,
    type BackupActionKind,
  } from '../../scripts/chat-backup';
  import {
    waBackupRestore,
    waBackupSkip,
    waBackupStatus,
  } from '../../lib/tauri/chat-backup';
  import { portalToShell } from '../../scripts/portal';

  interface Props {
    view: StorageGateView;
    storage?: WaStorageState;
    locked?: boolean;
    onbusy?: (kind: BackupActionKind | null) => void;
  }

  let {
    view,
    storage = { phase: 'starting' },
    locked = true,
    onbusy,
  }: Props = $props();

  const backup = createChatBackup({
    status: waBackupStatus,
    restore: waBackupRestore,
    skip: waBackupSkip,
    onChange: () => {
      syncBackup();
      scheduleFocusIfLost();
    },
  });
  let backupGate = $state(backup.gate());
  let latestGate = backupGate;
  let backupNotice = $state<string | null>(null);
  let restoreButton = $state<HTMLButtonElement | null>(null);
  let skipButton = $state<HTMLButtonElement | null>(null);
  let activeAction: 'restore' | 'skip' | null = null;
  let notifiedBusy: BackupActionKind | null = null;

  /** Espera al siguiente pintado del DOM (como `tick`) sin depender de imports del arnés. */
  async function afterDomUpdate(): Promise<void> {
    await Promise.resolve();
    await Promise.resolve();
  }

  function notifyBusy(kind: BackupActionKind | null): void {
    if (kind === notifiedBusy) return;
    notifiedBusy = kind;
    if (typeof onbusy === 'function') onbusy(kind);
  }

  function syncBackup(): void {
    latestGate = backup.gate();
    backupGate = latestGate;
    notifyBusy(latestGate.busy ?? null);
    const next = backup.takeNotice();
    if (next !== null) backupNotice = next;
  }

  function focusIsLost(): boolean {
    if (typeof document === 'undefined') return false;
    const active = document.activeElement;
    return !active || active === document.body;
  }

  /** Mismo trato que Reintentar: solo si el foco se perdió, ya pintado el DOM. */
  function scheduleFocusIfLost(): void {
    void afterDomUpdate().then(() => {
      if (typeof document === 'undefined' || locked) return;
      if (!view.visible || view.kind !== 'error' || activeAction === null) return;
      if (!focusIsLost()) return;
      const preferred =
        activeAction === 'restore' && latestGate.restore.visible && !latestGate.restore.disabled
          ? restoreButton
          : activeAction === 'skip' && latestGate.skip.visible && !latestGate.skip.disabled
            ? skipButton
            : null;
      preferred?.focus();
    });
  }

  function afterBackupChange(): void {
    syncBackup();
    scheduleFocusIfLost();
  }

  function runBackup(kind: 'restore' | 'skip'): void {
    activeAction = kind;
    const action = kind === 'restore' ? backup.restore() : backup.skip();
    syncBackup();
    scheduleFocusIfLost();
    void action.then(afterBackupChange, afterBackupChange);
  }

  function closeNotice(): void {
    backupNotice = null;
    void afterDomUpdate().then(() => {
      if (typeof document === 'undefined') return;
      const doc = document;
      const byId = (id: string): HTMLElement | null =>
        typeof doc.getElementById === 'function' ? doc.getElementById(id) : null;
      const preferred =
        latestGate.restore.visible && !latestGate.restore.disabled && restoreButton
          ? restoreButton
          : latestGate.skip.visible && !latestGate.skip.disabled && skipButton
            ? skipButton
            : byId('storage-gate-retry') ?? byId('storage-gate-start-over');
      const fallback =
        preferred ??
        (typeof doc.querySelector === 'function'
          ? doc.querySelector<HTMLElement>(
              '#app-shell button:not([disabled]), #app-shell [href], #app-shell [tabindex="0"]',
            )
          : null);
      fallback?.focus();
    });
  }

  $effect(() => {
    const current = storage;
    backup.setStorage(current);
    syncBackup();
    void backup.refresh().then(afterBackupChange, afterBackupChange);
  });

  $effect(() => {
    const isLocked = locked;
    backup.setLocked(isLocked);
    if (isLocked) activeAction = null;
    syncBackup();
    if (!isLocked) void backup.refresh().then(afterBackupChange, afterBackupChange);
  });

  $effect(() => {
    if (view.kind !== 'error' || !view.visible) activeAction = null;
  });

  $effect(() => {
    return () => {
      backup.dispose();
      notifyBusy(null);
    };
  });

  const backupIsBusy = $derived(
    backupGate.busy === 'restore' || backupGate.busy === 'skip',
  );
</script>

{#if backupGate.restore.visible}
  <button
    bind:this={restoreButton}
    id="storage-gate-backup-restore"
    type="button"
    onclick={() => runBackup('restore')}
    disabled={backupGate.restore.disabled || view.retrying || view.startingOver}
    aria-busy={backupIsBusy ? 'true' : 'false'}
    aria-describedby="storage-gate-backup-restore-help"
    class="glass-button min-h-11 w-full rounded-full px-gutter-xl py-gutter-md font-label
      text-label-lg text-on-surface transition-colors hover:bg-surface-container-high
      focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary
      disabled:cursor-not-allowed">{backupGate.restore.label}</button
  >
  <p id="storage-gate-backup-restore-help" class="text-body-sm text-on-surface-variant">
    {BACKUP_RESTORE_CONFIRMATION}
  </p>
{/if}
{#if backupGate.skip.visible}
  <button
    bind:this={skipButton}
    id="storage-gate-backup-skip"
    type="button"
    onclick={() => runBackup('skip')}
    disabled={backupGate.skip.disabled || view.retrying || view.startingOver}
    aria-busy={backupIsBusy ? 'true' : 'false'}
    aria-describedby="storage-gate-backup-skip-help"
    class="glass-button min-h-11 w-full rounded-full px-gutter-xl py-gutter-md font-label
      text-label-lg text-on-surface transition-colors hover:bg-surface-container-high
      focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary
      disabled:cursor-not-allowed">{backupGate.skip.label}</button
  >
  <p id="storage-gate-backup-skip-help" class="text-body-sm text-on-surface-variant">
    {BACKUP_SKIP_CONFIRMATION}
  </p>
{/if}
<p role="status" aria-live="polite" class="min-h-5 text-body-sm text-error">
  {backupGate.message}
</p>

<div
  id="storage-backup-notice"
  role="status"
  aria-live="polite"
  use:portalToShell
  class="glass-menu fixed bottom-gutter-lg left-1/2 z-50 flex w-[min(92vw,30rem)]
    -translate-x-1/2 flex-wrap items-center justify-between gap-gutter-md rounded-2xl
    px-gutter-lg py-gutter-md text-on-surface transition-opacity"
  class:pointer-events-none={backupNotice === null}
  class:opacity-0={backupNotice === null}
>
  <p class="min-w-0 flex-1 text-body-sm text-on-surface">{backupNotice ?? ''}</p>
  {#if backupNotice}
    <button
      type="button"
      onclick={() => closeNotice()}
      class="glass-button min-h-11 shrink-0 rounded-full px-gutter-md py-gutter-xs font-label
        text-label-sm text-on-surface focus-visible:outline-2 focus-visible:outline-offset-2
        focus-visible:outline-primary">Cerrar</button
    >
  {/if}
</div>

<style>
  #storage-gate-backup-restore:disabled,
  #storage-gate-backup-skip:disabled {
    opacity: 1;
    border-color: color-mix(in srgb, var(--color-outline) 55%, transparent) !important;
    background-color: var(--color-surface-container-high) !important;
    color: var(--color-on-surface-variant) !important;
    box-shadow: none;
  }
</style>
