<script lang="ts">
  import type { StorageGateView } from '../../scripts/storage-gate';
  import type { WaStorageState } from '../../types/wa-storage';
  import StorageGateBackup from './StorageGateBackup.svelte';

  interface Props {
    view: StorageGateView;
    message: string;
    storage?: WaStorageState;
    locked?: boolean;
    onretry: () => void;
    onstartover: () => void;
    button?: HTMLButtonElement | null;
  }

  let {
    view,
    message,
    storage = { phase: 'starting' },
    locked = true,
    onretry,
    onstartover,
    button = $bindable<HTMLButtonElement | null>(null),
  }: Props = $props();

  let backupBusy = $state<'restore' | 'skip' | null>(null);
</script>

<section
  id="storage-gate"
  hidden={!view.visible}
  class="fixed inset-0 z-40 flex justify-center overflow-y-auto p-gutter-md text-on-surface
    lg:p-page-margin"
>
  <div class="prism-backdrop" aria-hidden="true"></div>
  <div
    id="storage-gate-migrating"
    role="status"
    aria-live="polite"
    aria-atomic="true"
    aria-labelledby="storage-gate-migrating-title"
    hidden={view.kind !== 'migrating'}
    class="glass-float relative z-10 my-auto flex w-full max-w-sm flex-col items-center
      gap-gutter-md rounded-2xl p-gutter-lg text-center lg:gap-gutter-lg lg:p-section"
  >
    <span
      class="inline-flex h-9 w-9 items-center justify-center text-primary lg:h-10 lg:w-10
        [&>svg]:h-full [&>svg]:w-full"
      aria-hidden="true"
    >
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
        <path
          transform="translate(0 24) scale(0.025)"
          d="M240-80q-33 0-56.5-23.5T160-160v-400q0-33 23.5-56.5T240-640h40v-80q0-83 58.5-141.5T480-920q83 0 141.5 58.5T680-720v80h40q33 0 56.5 23.5T800-560v400q0 33-23.5 56.5T720-80H240Zm0-80h480v-400H240v400Zm240-120q33 0 56.5-23.5T560-360q0-33-23.5-56.5T480-440q-33 0-56.5 23.5T400-360q0 33 23.5 56.5T480-280ZM360-640h240v-80q0-50-35-85t-85-35q-50 0-85 35t-35 85v80ZM240-160v-400 400Z"
        />
      </svg>
    </span>
    <div>
      <h1 id="storage-gate-migrating-title" class="font-headline text-headline-lg">
        {view.title}
      </h1>
      <p class="mt-gutter-sm text-body-md text-on-surface-variant">{view.explanation}</p>
    </div>
    <span
      class="storage-gate-spinner h-5 w-5 rounded-full border-2 border-primary border-t-transparent motion-safe:animate-spin"
      aria-hidden="true"
    ></span>
  </div>
  <div
    id="storage-gate-error"
    role="alert"
    aria-live="assertive"
    aria-labelledby="storage-gate-title"
    aria-describedby={view.recovery
      ? 'storage-gate-explanation storage-gate-action storage-gate-recovery'
      : 'storage-gate-explanation storage-gate-action'}
    hidden={view.kind !== 'error'}
    class="glass-float relative z-10 my-auto flex w-full max-w-sm flex-col items-center
      gap-gutter-md rounded-2xl p-gutter-lg text-center lg:gap-gutter-lg lg:p-section"
  >
    <span
      class="inline-flex h-9 w-9 items-center justify-center text-error lg:h-10 lg:w-10
        [&>svg]:h-full [&>svg]:w-full"
      aria-hidden="true"
    >
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor">
        <path
          transform="translate(0 24) scale(0.025)"
          d="M480-280q17 0 28.5-11.5T520-320q0-17-11.5-28.5T480-360q-17 0-28.5 11.5T440-320q0 17 11.5 28.5T480-280Zm-40-160h80v-240h-80v240Zm40 360q-83 0-156-31.5T197-197q-54-54-85.5-127T80-480q0-83 31.5-156T197-763q54-54 127-85.5T480-880q83 0 156 31.5T763-763q54 54 85.5 127T880-480q0 83-31.5 156T763-197q-54 54-127 85.5T480-80Zm0-80q134 0 227-93t93-227q0-134-93-227t-227-93q-134 0-227 93t-93 227q0 134 93 227t227 93Zm0-320Z"
        />
      </svg>
    </span>
    <div>
      <h1 id="storage-gate-title" class="font-headline text-headline-lg">{view.title}</h1>
      <p id="storage-gate-explanation" class="mt-gutter-sm text-body-md text-on-surface-variant">
        {view.explanation}
      </p>
    </div>
    <div class="w-full text-left">
      <p class="font-label text-label-md text-on-surface">Qué hacer</p>
      <p id="storage-gate-action" class="mt-gutter-xs text-body-md text-on-surface-variant">
        {view.action}
      </p>
    </div>
    <button
      bind:this={button}
      id="storage-gate-retry"
      type="button"
      onclick={onretry}
      disabled={view.retrying || view.startingOver || backupBusy !== null}
      aria-busy={view.retrying || backupBusy !== null}
      class="min-h-11 w-full rounded-full border border-glass-specular/70 bg-primary px-gutter-xl
        py-gutter-md font-label text-label-lg text-on-primary shadow-sm transition-opacity
        hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2
        focus-visible:outline-primary disabled:cursor-not-allowed"
      >{view.retryLabel}</button
    >
    {#if view.canStartOver}
      <button
        id="storage-gate-start-over"
        type="button"
        onclick={onstartover}
        disabled={view.startingOver || view.retrying || backupBusy !== null}
        aria-busy={view.startingOver || view.retrying || backupBusy !== null}
        class="glass-button min-h-11 w-full rounded-full px-gutter-xl py-gutter-md font-label
          text-label-lg text-on-surface transition-colors hover:bg-surface-container-high
          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary
          disabled:cursor-not-allowed">{view.startOverLabel}</button
      >
      {#if view.recovery}
        <p id="storage-gate-recovery" class="text-body-sm text-on-surface-variant">
          {view.recovery}
        </p>
      {/if}
    {/if}
    <StorageGateBackup
      {view}
      {storage}
      {locked}
      onbusy={(kind) => (backupBusy = kind)}
    />
    <p role="status" aria-live="polite" class="min-h-5 text-body-sm text-error">{message}</p>
    <p class="text-body-sm text-on-surface-variant">
      Código: <code class="rounded-md bg-surface-container-high px-1.5 py-0.5">{view.code}</code>
    </p>
  </div>
</section>

<style>
  /* Fondo opaco también en temas de escritorio (OLED, macos…), donde el prisma
     se oculta y la app queda transparente: nada de la app debe verse detrás. */
  #storage-gate {
    background-color: var(--window-fallback, var(--color-background));
  }
  /* Con la franja de presentación activa, la tarjeta se centra y desplaza
     bajo sus 32 px en vez de quedar tapada por ella. */
  :global(html[data-presentation='on']) #storage-gate {
    top: 32px;
  }
  /* La CSP bloquea el atributo style; el id supera a html.platform-macos .prism-backdrop. */
  #storage-gate .prism-backdrop {
    display: block;
    opacity: 1;
    background-color: var(--window-fallback, var(--prism-base, var(--color-background)));
  }
  #storage-gate-retry:disabled,
  #storage-gate-start-over:disabled {
    opacity: 1;
    border-color: color-mix(in srgb, var(--color-outline) 55%, transparent) !important;
    background-color: var(--color-surface-container-high) !important;
    color: var(--color-on-surface-variant) !important;
    box-shadow: none;
  }
  @media (prefers-reduced-motion: reduce) {
    #storage-gate .storage-gate-spinner {
      animation: none;
    }
  }
</style>
