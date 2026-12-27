<script lang="ts">
  import { onMount } from 'svelte';
  import { loadProfile, onProfileUpdate, whenShellReady } from '../../../scripts/f5-data';
  import { isShellReady } from '../../../scripts/media-data';
  import { retryUntil } from '../../../scripts/retry';
  import { onAccountChange } from '../../../scripts/account-reset';
  import ProfileAvatar from './ProfileAvatar.svelte';

  let avatar = $state<string | null>(null);
  let mounted = false;
  let revision = 0;
  let refreshing = false;

  async function refresh(): Promise<void> {
    if (refreshing) return;
    refreshing = true;
    const current = ++revision;
    try {
      const profile = await retryUntil(() => loadProfile(true), {
        isCancelled: () => !mounted || !isShellReady(),
        maxAttempts: 2,
      });
      if (mounted && current === revision && isShellReady()) avatar = profile.avatar;
    } catch {
      // Sin foto disponible: ProfileAvatar conserva el respaldo «YO».
    } finally {
      refreshing = false;
    }
  }

  function release(): void {
    revision += 1;
    avatar = null;
  }

  onMount(() => {
    mounted = true;
    const onLock = (event: Event): void => {
      if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) release();
    };
    window.addEventListener('shell-lock-changed', onLock);
    const stopAccount = onAccountChange((change) => {
      if (change.type === 'reset') release();
    });
    const stopReady = whenShellReady(() => {
      void refresh();
    });
    const stopUpdates = onProfileUpdate(() => {
      void refresh();
    });
    const onState = (event: Event): void => {
      const state = (event as CustomEvent<{ state?: unknown }>).detail?.state;
      if (state === 'connected' && mounted && isShellReady()) void refresh();
    };
    window.addEventListener('wa-state-change', onState);
    return () => {
      mounted = false;
      window.removeEventListener('shell-lock-changed', onLock);
      window.removeEventListener('wa-state-change', onState);
      stopAccount();
      stopReady();
      stopUpdates();
    };
  });
</script>

<ProfileAvatar {avatar} />
