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

  async function refresh(): Promise<void> {
    const current = ++revision;
    try {
      const profile = await retryUntil(() => loadProfile(true), {
        isCancelled: () => !mounted || !isShellReady(),
      });
      if (mounted && current === revision && isShellReady()) avatar = profile.avatar;
    } catch {
      // Sin foto disponible: ProfileAvatar conserva el respaldo «YO».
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
    return () => {
      mounted = false;
      window.removeEventListener('shell-lock-changed', onLock);
      stopAccount();
      stopReady();
      stopUpdates();
    };
  });
</script>

<ProfileAvatar {avatar} />
