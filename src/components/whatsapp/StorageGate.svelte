<script lang="ts">
  import { onMount } from 'svelte';
  import {
    onWaStorage,
    waStorageRetry,
    waStorageStartOver,
    waStorageStatus,
  } from '../../lib/tauri/wa-storage';
  import type { WaStorageCode, WaStorageState } from '../../types/wa-storage';
  import {
    STORAGE_ACTION_WAIT_MS,
    STORAGE_AUTO_RETRY_DELAY_MS,
    STORAGE_RETRY_ERROR,
    STORAGE_START_OVER_ERROR,
    STORAGE_STILL_BLOCKED,
    isAutoRetryState,
    isCancelledError,
    normalizeStorageCode,
    normalizeStorageState,
    storageGateView,
  } from '../../scripts/storage-gate';
  import StorageGateCard from './StorageGateCard.svelte';

  let storage = $state<WaStorageState>({ phase: 'starting' });
  let retrying = $state(false);
  let startingOver = $state(false);
  let locked = $state(true);
  let lockKeyringAlert = $state(false);
  let actionError = $state<'' | 'retry' | 'start_over'>('');
  let notice = $state('');
  let autoRetryElapsed = $state(false);
  let retryButton = $state<HTMLButtonElement | null>(null);

  const view = $derived(
    storageGateView(storage, {
      locked,
      lockKeyringAlert,
      retrying,
      startingOver,
      autoRetryElapsed,
    }),
  );
  const message = $derived(
    actionError === 'retry'
      ? STORAGE_RETRY_ERROR
      : actionError === 'start_over'
        ? STORAGE_START_OVER_ERROR
        : notice,
  );

  let revision = 0;
  let actionAttempt = 0;
  let disposed = false;
  let wasVisible = false;
  let returnFocus: HTMLElement | null = null;
  let focusMoved = false;
  let expectedRetryCode: WaStorageCode | null = null;
  let autoRetryActive = false;
  let busyTimer: ReturnType<typeof setTimeout> | undefined;
  let waitTimer: ReturnType<typeof setTimeout> | undefined;

  /** Lee el bloqueo y el aviso de llavero ya pintados por el shell y la pantalla de bloqueo. */
  function readLockState(): void {
    const explicitUnlocked = document.documentElement.dataset.locked === 'false';
    const lockScreen = document.getElementById('lock-screen');
    const keyring = document.getElementById('lock-keyring-error');
    lockKeyringAlert = Boolean(keyring && !keyring.hidden);
    const lockVisible = lockScreen ? !lockScreen.hidden : !explicitUnlocked;
    locked = !explicitUnlocked || lockVisible || lockKeyringAlert;
  }

  function clearAutoRetryTimer(): void {
    if (busyTimer !== undefined) {
      clearTimeout(busyTimer);
      busyTimer = undefined;
    }
  }

  function clearWaitTimer(): void {
    if (waitTimer !== undefined) {
      clearTimeout(waitTimer);
      waitTimer = undefined;
    }
  }

  function startAutoRetryDelay(): void {
    clearAutoRetryTimer();
    autoRetryActive = true;
    autoRetryElapsed = false;
    busyTimer = setTimeout(() => {
      busyTimer = undefined;
      if (!disposed && autoRetryActive) autoRetryElapsed = true;
    }, STORAGE_AUTO_RETRY_DELAY_MS);
  }

  function resetAutoRetryDelay(): void {
    clearAutoRetryTimer();
    autoRetryActive = false;
    autoRetryElapsed = false;
  }

  function waitForNextEvent(attempt: number, release: () => void): void {
    clearWaitTimer();
    waitTimer = setTimeout(() => {
      waitTimer = undefined;
      if (!disposed && attempt === actionAttempt) release();
    }, STORAGE_ACTION_WAIT_MS);
  }

  function applyState(next: WaStorageState): void {
    if (disposed) return;
    const normalized = normalizeStorageState(next);
    revision += 1;
    actionAttempt += 1;
    clearWaitTimer();
    retrying = false;
    startingOver = false;
    actionError = '';
    if (isAutoRetryState(normalized)) {
      // Un evento repetido de busy u other no reinicia la cuenta de 3 s.
      if (!autoRetryActive) startAutoRetryDelay();
    } else {
      resetAutoRetryDelay();
    }
    const incomingCode =
      normalized.phase === 'error' || normalized.phase === 'key_error'
        ? normalizeStorageCode(normalized.code)
        : null;
    notice =
      expectedRetryCode !== null && incomingCode === expectedRetryCode
        ? STORAGE_STILL_BLOCKED
        : '';
    expectedRetryCode = null;
    storage = normalized;
  }

  async function handleRetry(): Promise<void> {
    if (
      disposed ||
      retrying ||
      startingOver ||
      view.kind !== 'error' ||
      view.code === undefined
    ) {
      return;
    }
    const attempt = ++actionAttempt;
    retrying = true;
    actionError = '';
    notice = '';
    expectedRetryCode = view.code;
    try {
      await waStorageRetry();
    } catch {
      if (!disposed && attempt === actionAttempt) {
        expectedRetryCode = null;
        retrying = false;
        actionError = 'retry';
      }
      return;
    }
    if (!disposed && attempt === actionAttempt) {
      // La llamada vuelve al instante: sigue ocupado hasta el evento o 20 s.
      waitForNextEvent(attempt, () => {
        retrying = false;
      });
    }
  }

  async function handleStartOver(): Promise<void> {
    if (
      disposed ||
      retrying ||
      startingOver ||
      view.kind !== 'error' ||
      !view.canStartOver
    ) {
      return;
    }
    const attempt = ++actionAttempt;
    startingOver = true;
    actionError = '';
    notice = '';
    expectedRetryCode = null;
    try {
      await waStorageStartOver();
    } catch (error) {
      if (!disposed && attempt === actionAttempt) {
        startingOver = false;
        actionError = isCancelledError(error) ? '' : 'start_over';
      }
      return;
    }
    if (!disposed && attempt === actionAttempt) {
      waitForNextEvent(attempt, () => {
        startingOver = false;
      });
    }
  }

  $effect(() => {
    const visible = view.visible;
    const kind = view.kind;
    const busy = view.retrying || view.startingOver;
    const shell = document.getElementById('app-shell');
    if (shell) {
      if (visible) shell.inert = true;
      else if (!locked && !lockKeyringAlert) shell.inert = false;
    }
    if (!visible) {
      if (!wasVisible) return;
      wasVisible = false;
      const target = focusMoved && !locked && !lockKeyringAlert ? returnFocus : null;
      focusMoved = false;
      returnFocus = null;
      if (target && target.isConnected !== false && typeof target.focus === 'function') {
        target.focus();
      }
      return;
    }
    if (!wasVisible) {
      wasVisible = true;
      const active = document.activeElement as HTMLElement | null;
      returnFocus = active && active !== document.body ? active : null;
    }
    if (kind === 'error' && !busy && retryButton) {
      const inside = document.activeElement === retryButton;
      if (!focusMoved || !inside) {
        retryButton.focus();
        focusMoved = true;
      }
    }
  });

  onMount(() => {
    disposed = false;
    readLockState();
    window.addEventListener('shell-lock-changed', readLockState);
    let unlistenStorage: (() => void) | undefined;
    void onWaStorage(applyState)
      .then((unlisten) => {
        if (disposed) unlisten();
        else unlistenStorage = unlisten;
      })
      .catch(() => {});
    const seen = revision;
    void waStorageStatus()
      .then((next) => {
        if (!disposed && revision === seen) applyState(next);
      })
      .catch(() => {});
    return () => {
      disposed = true;
      clearAutoRetryTimer();
      clearWaitTimer();
      window.removeEventListener('shell-lock-changed', readLockState);
      unlistenStorage?.();
      unlistenStorage = undefined;
    };
  });
</script>

<StorageGateCard
  {view}
  {message}
  onretry={handleRetry}
  onstartover={handleStartOver}
  bind:button={retryButton}
/>
