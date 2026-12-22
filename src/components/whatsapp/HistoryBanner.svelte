<script lang="ts">
  import {
    HISTORY_BANNER_TEXT,
    HISTORY_RELINK_CONFIRM_TEXT,
  } from '../../scripts/history-notice';
  import Icon from '../ui/Icon.svelte';

  interface Props {
    onrelink: () => Promise<boolean>;
    ondismiss: () => void;
  }
  let { onrelink, ondismiss }: Props = $props();

  let busy = $state(false);
  let confirming = $state(false);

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
    <Icon name="schedule" class="h-5 w-5 shrink-0 text-primary" />
    {#if confirming}
      <div class="flex min-w-0 flex-col gap-0.5">
        <p class="font-title text-title-md text-on-surface">¿Volver a vincular?</p>
        <p class="font-body text-body-sm text-on-surface-variant">{HISTORY_RELINK_CONFIRM_TEXT}</p>
      </div>
    {:else}
      <p class="font-body text-body-sm text-on-surface-variant">{HISTORY_BANNER_TEXT}</p>
    {/if}
  </div>
  {#if confirming}
    <div class="flex items-center justify-end gap-gutter-xs">
      <button
        type="button"
        disabled={busy}
        onclick={() => { confirming = false; }}
        class="rounded-full px-gutter-md py-gutter-xs font-label text-label-sm
          text-on-surface-variant hover:bg-surface-container-high disabled:opacity-50"
      >Cancelar</button>
      <button
        type="button"
        disabled={busy}
        onclick={() => void relink()}
        class="rounded-full bg-primary px-gutter-md py-gutter-xs font-label text-label-sm
          text-on-primary shadow-sm hover:bg-primary-container disabled:opacity-50"
      >{busy ? 'Cerrando…' : 'Cerrar sesión y pedir QR'}</button>
    </div>
  {:else}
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
        onclick={() => { confirming = true; }}
        class="rounded-full bg-primary px-gutter-md py-gutter-xs font-label text-label-sm
          text-on-primary shadow-sm hover:bg-primary-container disabled:opacity-50"
      >Volver a vincular</button>
    </div>
  {/if}
</div>
