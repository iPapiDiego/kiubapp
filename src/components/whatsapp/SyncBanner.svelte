<script lang="ts">
  import { getChatsStore } from '../../scripts/chats-store.svelte';

  interface Props {
    percent?: number | null;
  }

  let { percent = null }: Props = $props();
  const store = getChatsStore();
  const value = $derived(store.syncPercent ?? percent);
  // 0 es «el teléfono aún no dio un avance»: sin número y con barra indeterminada.
  const shown = $derived(value || undefined);
  const phase = $derived(store.syncPhase);
  const chats = $derived(store.syncChats);
  const chatLabel = $derived(`${chats} ${chats === 1 ? 'chat' : 'chats'}`);
  const visible = $derived(value !== null && value < 100);
</script>

{#if visible && store.syncStalled}
  <div
    class="glass-card flex items-center justify-between gap-gutter-sm rounded-xl p-gutter-md"
    role="status"
    aria-live="polite"
  >
    <div class="flex min-w-0 flex-col gap-0.5">
      <p class="font-title text-title-md text-on-surface">El teléfono dejó de enviar chats</p>
      <p class="font-body text-body-sm text-on-surface-variant">
        {shown ? `${shown} % · ` : ''}{chatLabel}. Abre WhatsApp en el teléfono para reanudar la carga
      </p>
    </div>
    <button
      type="button"
      onclick={() => store.dismissSyncStall()}
      class="shrink-0 rounded-full bg-primary px-gutter-md py-gutter-xs font-label text-label-sm
        text-on-primary shadow-sm hover:bg-primary-container"
    >Seguir</button>
  </div>
{:else if visible && phase !== 'stalled'}
  <div
    class="glass-card flex flex-col gap-gutter-xs rounded-xl p-gutter-md"
    role="progressbar"
    aria-label="Progreso de sincronización"
    aria-valuemin="0"
    aria-valuemax="100"
    aria-valuenow={shown}
  >
    <div class="flex items-start justify-between gap-gutter-sm">
      <span class="font-title text-title-md text-on-surface">
        Trayendo tus chats anteriores…
      </span>
      {#if shown}
        <span class="shrink-0 font-body text-body-sm text-on-surface-variant tabular-nums">{shown}%</span>
      {/if}
    </div>
    <p class="font-body text-body-sm text-on-surface-variant">
      {chatLabel} · Abre WhatsApp en el teléfono y déjalo en pantalla hasta terminar
    </p>
    <div class="h-1 w-full overflow-hidden rounded-full bg-surface-container-highest">
      {#if shown}
        <div
          class="h-full rounded-full bg-primary transition-all duration-surface-enter"
          style={`width: ${shown}%`}
        ></div>
      {:else}
        <div class="h-full w-1/3 animate-pulse motion-reduce:animate-none rounded-full bg-primary"></div>
      {/if}
    </div>
  </div>
{/if}
