<script lang="ts">
  import { HISTORY_NOTICE_TEXT } from '../../scripts/history-notice';
  import Icon from '../ui/Icon.svelte';

  interface Props {
    onrelink: () => Promise<boolean>;
    ondismiss: () => void;
  }
  let { onrelink, ondismiss }: Props = $props();

  let busy = $state(false);

  async function relink(): Promise<void> {
    if (busy) return;
    busy = true;
    try {
      await onrelink();
    } finally {
      busy = false;
    }
  }
</script>

<div
  class="glass-card flex flex-col gap-gutter-xs rounded-xl p-gutter-md"
  role="status"
  aria-live="polite"
>
  <div class="flex items-start gap-gutter-sm">
    <Icon name="schedule" class="h-5 w-5 text-primary" />
    <p class="font-body text-body-sm text-on-surface-variant">{HISTORY_NOTICE_TEXT}</p>
  </div>
  <div class="flex items-center justify-end gap-gutter-xs">
    <button
      type="button"
      disabled={busy}
      onclick={ondismiss}
      class="rounded-full px-gutter-md py-gutter-xs font-label text-label-sm
        text-on-surface-variant hover:bg-surface-container-high disabled:opacity-50"
    >Ahora no</button>
    <button
      type="button"
      disabled={busy}
      onclick={() => void relink()}
      class="rounded-full bg-primary px-gutter-md py-gutter-xs font-label text-label-sm
        text-on-primary shadow-sm hover:bg-primary-container disabled:opacity-50"
    >{busy ? 'Cerrando…' : 'Volver a vincular'}</button>
  </div>
</div>
