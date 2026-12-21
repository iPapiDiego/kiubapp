<script lang="ts">
  import { initialsFor } from '../../../scripts/chats-logic';
  import {
    callSubtitle,
    callTitle,
    formatCallDuration,
    isGroupCall,
    shortName,
    type CallGroup,
  } from '../../../scripts/calls-logic';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    group: CallGroup;
    now: number;
    status: string;
    error: string;
    oncall: (kind: 'voice' | 'video') => void;
    onopenchat: () => void;
  }

  let { group, now, status, error, oncall, onopenchat }: Props = $props();

  const CARD = 'glass-card flex flex-wrap items-center justify-between gap-gutter-sm rounded-2xl '
    + 'p-gutter-md lg:p-gutter-lg';
  const ICON_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center '
    + 'rounded-full text-on-surface transition-colors duration-state-change disabled:opacity-50';

  const first = $derived(shortName(group.name));
  const groupChat = $derived(isGroupCall(group.latest));
</script>

<main class="glass-main flex h-full min-h-0 min-w-0 flex-col">
  <header
    class="glass-bar flex items-center justify-between gap-gutter-md border-b
      border-glass-specular/60 px-gutter-xl py-gutter-lg"
  >
    <div class="flex min-w-0 items-center gap-gutter-md">
      <span
        class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2
          border-glass-specular/90 font-title text-title-md shadow-sm
          {groupChat
            ? 'bg-primary-container text-on-primary-container'
            : 'bg-secondary-container text-on-secondary-container'}"
        aria-hidden="true">{initialsFor(group.name)}</span
      >
      <div class="min-w-0">
        <h2 class="truncate font-headline text-headline-md text-on-surface">{group.name}</h2>
        <p class="truncate text-body-sm text-primary">Se abre en la app oficial de WhatsApp</p>
      </div>
    </div>
    <div class="flex shrink-0 items-center gap-gutter-xs">
      <button type="button" aria-label="Ir al chat" title="Ir al chat" onclick={onopenchat}
        class={ICON_BUTTON}>
        <Icon name="chat" class="h-5 w-5" />
      </button>
      <button type="button" aria-label="Información de llamada (próximamente)" title="Próximamente"
        disabled class={ICON_BUTTON}>
        <Icon name="info" class="h-5 w-5" />
      </button>
    </div>
  </header>

  <div class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-lg overflow-y-auto p-gutter-xl">
    {#if error}
      <p role="alert" class="rounded-xl border border-error bg-error-container/40 px-gutter-md py-gutter-sm text-body-sm text-error">
        {error}
      </p>
    {/if}
    {#if status}
      <p role="status" aria-live="polite"
        class="glass-field rounded-xl px-gutter-md py-gutter-sm text-body-sm text-primary">
        {status}
      </p>
    {/if}

    <section class={CARD}>
      <div class="flex min-w-0 items-center gap-gutter-md">
        <span
          class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full
            bg-secondary-container text-primary"
          aria-hidden="true"
        >
          <Icon name="videocam" class="h-5 w-5" />
        </span>
        <div class="min-w-0">
          <h3 class="font-title text-title-lg text-on-surface">Iniciar llamada con {first}</h3>
          <p class="text-body-sm text-on-surface-variant">
            Se abre en la app oficial de WhatsApp
          </p>
        </div>
      </div>
      <div class="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-gutter-sm">
        <button
          type="button"
          onclick={() => oncall('voice')}
          class="inline-flex min-h-9 items-center gap-gutter-xs rounded-full border
            border-outline px-gutter-lg py-gutter-xs font-label text-label-md text-on-surface
            transition-colors duration-state-change hover:bg-surface-container-high"
        >
          <Icon name="call" class="h-4 w-4" />
          Voz
        </button>
        <button
          type="button"
          onclick={() => oncall('video')}
          class="inline-flex min-h-9 items-center gap-gutter-xs rounded-full bg-primary
            px-gutter-lg py-gutter-xs font-label text-label-md text-on-primary shadow-sm
            transition-opacity hover:opacity-95"
        >
          <Icon name="videocam" class="h-4 w-4" />
          Videollamada
        </button>
      </div>
    </section>

    <section class={CARD}>
      <div class="flex min-w-0 items-center gap-gutter-md">
        <span
          class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full
            bg-secondary-container text-primary"
          aria-hidden="true"
        >
          <Icon name="link" class="h-5 w-5" />
        </span>
        <div class="min-w-0">
          <h3 class="font-title text-title-lg text-on-surface">Crear enlace de llamada</h3>
          <p class="text-body-sm text-on-surface-variant">
            Comparte un enlace rápido para unirte por voz o vídeo
          </p>
        </div>
      </div>
      <div class="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-gutter-sm">
        <span class="font-label text-label-sm text-on-surface-variant">Próximamente</span>
        <button
          type="button"
          disabled
          title="Próximamente"
          aria-label="Compartir enlace (próximamente)"
          class="inline-flex min-h-9 items-center gap-gutter-xs rounded-full glass-tint [--glass-tint-o:70%] [--glass-tint-color:var(--color-secondary-container)]
            px-gutter-lg py-gutter-xs font-label text-label-md text-on-surface-variant
            shadow-sm disabled:opacity-70"
        >
          <Icon name="share" class="h-4 w-4" />
          Compartir enlace
        </button>
      </div>
    </section>

    <section class="flex flex-col gap-gutter-md">
      <h3 class="font-title text-title-lg text-on-surface">Historial reciente con {first}</h3>
      {#if group.calls.length === 0}
        <p class="text-body-sm text-on-surface-variant">Sin llamadas registradas.</p>
      {:else}
        <div
          class="settings-rows glass-card flex flex-col rounded-2xl px-gutter-lg"
        >
          {#each group.calls as call (call.id)}
            <article class="flex items-center justify-between gap-gutter-md py-gutter-md">
              <div class="flex min-w-0 items-center gap-gutter-md">
                <span
                  class="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full
                    {call.direction === 'missed'
                      ? 'bg-error-container text-error'
                      : 'bg-secondary-container text-primary'}"
                  aria-hidden="true"
                >
                  <Icon
                    name={call.direction === 'out' ? 'call_made' : 'call_received'}
                    class="h-5 w-5"
                  />
                </span>
                <div class="min-w-0">
                  <p class="truncate font-title text-title-md text-on-surface">
                    {callTitle(call)}
                  </p>
                  <p class="truncate text-body-sm text-on-surface-variant">
                    {callSubtitle(call, now)}
                  </p>
                </div>
              </div>
              <span class="shrink-0 font-body text-body-sm tabular-nums text-on-surface-variant">
                {formatCallDuration(call.duration_s)}
              </span>
            </article>
          {/each}
        </div>
      {/if}
    </section>
  </div>
</main>
