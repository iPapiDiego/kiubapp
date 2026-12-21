<script lang="ts">
  interface Props {
    percent: number | null;
  }

  let { percent }: Props = $props();
</script>

{#if percent !== null && percent < 100}
  <div
    class="flex flex-col gap-gutter-xs rounded-xl border border-glass-specular/85
      bg-surface-container-lowest/55 p-gutter-md shadow-sm backdrop-blur-md"
    role="progressbar"
    aria-label="Progreso de sincronización"
    aria-valuemin="0"
    aria-valuemax="100"
    aria-valuenow={percent}
  >
    <div class="flex items-center justify-between gap-gutter-sm">
      <span class="font-label text-label-sm text-on-surface">Sincronizando chats…</span>
      <span class="font-mono text-mono-sm text-on-surface-variant tabular-nums">{percent}%</span>
    </div>
    <div class="h-1 w-full overflow-hidden rounded-full bg-surface-container-highest">
      <div
        class="h-full rounded-full bg-primary transition-all duration-surface-enter"
        style={`width: ${percent}%`}
      ></div>
    </div>
  </div>
{/if}
