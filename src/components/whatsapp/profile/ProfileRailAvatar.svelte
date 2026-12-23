<script lang="ts">
  import { onMount } from 'svelte';
  import { loadProfile, onProfileUpdate, whenShellReady } from '../../../scripts/f5-data';
  import { isShellReady } from '../../../scripts/media-data';
  import { retryUntil } from '../../../scripts/retry';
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
      if (mounted && current === revision) avatar = profile.avatar;
    } catch {
      // Sin foto disponible: ProfileAvatar conserva el respaldo «YO».
    }
  }

  onMount(() => {
    mounted = true;
    const stopReady = whenShellReady(() => {
      void refresh();
    });
    const stopUpdates = onProfileUpdate(() => {
      void refresh();
    });
    return () => {
      mounted = false;
      stopReady();
      stopUpdates();
    };
  });
</script>

<ProfileAvatar {avatar} />
