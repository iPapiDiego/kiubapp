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

  interface Props {
    group: CallGroup;
    now: number;
    status: string;
    error: string;
    oncall: (kind: 'voice' | 'video') => void;
    onopenchat: () => void;
  }

  let { group, now, status, error, oncall, onopenchat }: Props = $props();

  const ICON = {
    chat:
      'M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z',
    info: 'M11 7h2v2h-2V7zm0 4h2v6h-2v-6zm1-9C6.48 2 2 6.48 2 12s4.48 10 10 10 '
      + '10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 '
      + '8-8 8z',
    video:
      'M17 10.5V7c0-.55-.45-1-1-1H4c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h12c.55 0 '
      + '1-.45 1-1v-3.5l4 4v-11l-4 4z',
    voice:
      'M6.62 10.79c1.44 2.83 3.76 5.14 6.59 6.59l2.2-2.2c.27-.27.67-.36 1.02-.24 '
      + '1.12.37 2.33.57 3.57.57.55 0 1 .45 1 1V20c0 .55-.45 1-1 1-9.39 0-17-7.61-17-17 '
      + '0-.55.45-1 1-1h3.5c.55 0 1 .45 1 1 0 1.25.2 2.45.57 3.57.11.35.03.74-.25 '
      + '1.02l-2.2 2.2z',
    link: 'M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7'
      + 'c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1'
      + 's-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z',
    share:
      'M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05'
      + '-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47'
      + '.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 '
      + '2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92s2.92-1.31 '
      + '2.92-2.92-1.31-2.92-2.92-2.92z',
    out: 'M9 5v2h6.59L4 18.59 5.41 20 17 8.41V15h2V5H9z',
    in: 'M20 5.41 18.59 4 7 15.59V9H5v10h10v-2H8.41L20 5.41z',
  };
  const CARD = 'flex flex-wrap items-center justify-between gap-gutter-md rounded-2xl border '
    + 'border-glass-specular/90 bg-surface-container-lowest/65 p-gutter-lg shadow-sm '
    + 'backdrop-blur-xl';
  const ICON_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'border border-glass-specular/90 bg-surface-container-lowest/65 text-on-surface shadow-sm '
    + 'backdrop-blur-xl transition-colors duration-state-change '
    + 'hover:bg-surface-container-lowest/90 disabled:opacity-50';

  const first = $derived(shortName(group.name));
  const groupChat = $derived(isGroupCall(group.latest));

  function directionIcon(direction: string): string {
    return direction === 'out' ? ICON.out : ICON.in;
  }
</script>

<main class="flex h-full min-h-0 min-w-0 flex-col bg-surface-container-lowest/20 backdrop-blur-md">
  <header
    class="flex items-center justify-between gap-gutter-md border-b border-glass-specular/60
      bg-surface-container-lowest/45 px-gutter-xl py-gutter-lg backdrop-blur-xl"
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
        <p class="truncate text-body-sm text-primary">Disponible para llamada HD</p>
      </div>
    </div>
    <div class="flex shrink-0 items-center gap-gutter-xs">
      <button type="button" aria-label="Ir al chat" title="Ir al chat" onclick={onopenchat}
        class={ICON_BUTTON}>
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.chat} />
        </svg>
      </button>
      <button type="button" aria-label="Información de llamada (próximamente)" title="Próximamente"
        disabled class={ICON_BUTTON}>
        <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.info} />
        </svg>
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
        class="rounded-xl border border-glass-specular/80 bg-surface-container-lowest/60
          px-gutter-md py-gutter-sm text-body-sm text-primary shadow-sm">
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
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
            <path d={ICON.video} />
          </svg>
        </span>
        <div class="min-w-0">
          <h3 class="font-title text-title-lg text-on-surface">Iniciar llamada con {first}</h3>
          <p class="text-body-sm text-on-surface-variant">
            Audio espacial y vídeo cifrado de extremo a extremo
          </p>
        </div>
      </div>
      <div class="flex shrink-0 items-center gap-gutter-sm">
        <button
          type="button"
          onclick={() => oncall('voice')}
          class="inline-flex min-h-9 items-center gap-gutter-xs rounded-full border
            border-outline px-gutter-lg py-gutter-xs font-label text-label-md text-on-surface
            transition-colors duration-state-change hover:bg-surface-container-high"
        >
          <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.voice} />
          </svg>
          Voz
        </button>
        <button
          type="button"
          onclick={() => oncall('video')}
          class="inline-flex min-h-9 items-center gap-gutter-xs rounded-full bg-primary
            px-gutter-lg py-gutter-xs font-label text-label-md text-on-primary shadow-sm
            transition-opacity hover:opacity-95"
        >
          <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.video} />
          </svg>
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
          <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
            <path d={ICON.link} />
          </svg>
        </span>
        <div class="min-w-0">
          <h3 class="font-title text-title-lg text-on-surface">Crear enlace de llamada</h3>
          <p class="text-body-sm text-on-surface-variant">
            Comparte un enlace rápido para unirte por voz o vídeo
          </p>
        </div>
      </div>
      <div class="flex shrink-0 items-center gap-gutter-sm">
        <span class="font-label text-label-sm text-on-surface-variant">Próximamente</span>
        <button
          type="button"
          disabled
          title="Próximamente"
          aria-label="Compartir enlace (próximamente)"
          class="inline-flex min-h-9 items-center gap-gutter-xs rounded-full bg-secondary-container/70
            px-gutter-lg py-gutter-xs font-label text-label-md text-on-surface-variant
            shadow-sm disabled:opacity-70"
        >
          <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.share} />
          </svg>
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
          class="settings-rows flex flex-col rounded-2xl border border-glass-specular/90
            bg-surface-container-lowest/65 px-gutter-lg shadow-sm backdrop-blur-xl"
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
                  <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
                    <path d={directionIcon(call.direction)} />
                  </svg>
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
              <span class="shrink-0 font-mono text-mono-sm tabular-nums text-on-surface-variant">
                {formatCallDuration(call.duration_s)}
              </span>
            </article>
          {/each}
        </div>
      {/if}
    </section>
  </div>
</main>
