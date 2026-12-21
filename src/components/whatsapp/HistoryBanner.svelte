<script lang="ts">
  import { HISTORY_NOTICE_TEXT } from '../../scripts/history-notice';

  interface Props {
    onrelink: () => Promise<boolean>;
    ondismiss: () => void;
  }
  let { onrelink, ondismiss }: Props = $props();

  const ICON_HISTORY =
    'M13 3c-4.97 0-9 4.03-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 '
    + '7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42C8.27 19.99 10.51 21 13 21c4.97 '
    + '0 9-4.03 9-9s-4.03-9-9-9zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z';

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
  class="flex flex-col gap-gutter-xs rounded-xl border border-glass-specular/85
    bg-surface-container-lowest/60 p-gutter-md shadow-sm backdrop-blur-md"
  role="status"
  aria-live="polite"
>
  <div class="flex items-start gap-gutter-sm">
    <span
      class="inline-flex h-5 w-5 shrink-0 text-primary [&>svg]:h-full [&>svg]:w-full"
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" fill="currentColor"><path d={ICON_HISTORY} /></svg>
    </span>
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
