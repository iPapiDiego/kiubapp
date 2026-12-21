<script lang="ts">
  import type { WaProfile } from '../../../types/wa';

  interface Props {
    profile: WaProfile;
    demo?: boolean;
    onopenqr: () => void;
    onphoto: () => void;
  }

  let { profile, demo = false, onopenqr, onphoto }: Props = $props();

  const ICON = {
    qr: 'M3 11h8V3H3v8zm2-6h4v4H5V5zM3 21h8v-8H3v8zm2-6h4v4H5v-4zm8-12v8h8V3h-8zm6 6h-4V5h4v4zm-6 6h2v2h-2v-2zm2 2h2v2h-2v-2zm2-2h2v2h-2v-2z'
      + 'm0 4h2v-2h-2v2zm2-2h2v2h-2v-2z',
    camera:
      'M9 2 7.17 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2'
      + 'h-3.17L15 2H9zm3 15c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8a3 3 0 1 0 0 6 '
      + '3 3 0 0 0 0-6z',
    person:
      'M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2'
      + 'c0-2.66-5.33-4-8-4z',
    devices:
      'M4 6h18V4H4c-1.1 0-2 .9-2 2v11H0v3h14v-3H4V6zm19 2h-6c-.55 0-1 .45-1 1v10c0 .55.45 1 1 1h6'
      + 'c.55 0 1-.45 1-1V9c0-.55-.45-1-1-1zm-1 9h-4v-7h4v7z',
  };
  const ICON_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'border border-glass-specular/90 bg-surface-container-lowest/60 text-on-surface shadow-sm '
    + 'backdrop-blur-xl transition-colors duration-state-change hover:bg-surface-container-lowest/90 ';

  function linkClass(active: boolean): string {
    const base = 'flex w-full items-center gap-gutter-md rounded-lg border p-gutter-md text-left '
      + 'transition-colors duration-state-change';
    if (active) {
      return `${base} border-glass-specular bg-surface-container-lowest/70 shadow-sm backdrop-blur-xl`;
    }
    return `${base} border-transparent hover:border-glass-specular/70 hover:bg-surface-container-lowest/50 `
      + 'disabled:opacity-50';
  }
</script>

<aside
  aria-label="Resumen de perfil"
  class="flex h-full min-h-0 min-w-0 flex-col gap-gutter-lg border-r border-glass-specular/60
    bg-surface-container-lowest/30 p-gutter-lg backdrop-blur-xl"
>
  <header class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <h1 class="font-headline text-headline-lg text-on-surface">Mi perfil</h1>
    <button type="button" aria-label="Código QR" title="Código QR" onclick={onopenqr} class={ICON_BUTTON}>
      <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.qr} />
      </svg>
    </button>
  </header>

  <div
    class="flex flex-col items-center gap-gutter-md rounded-2xl border border-glass-specular
      bg-surface-container-lowest/65 p-gutter-xl text-center shadow-md backdrop-blur-xl"
  >
    <div class="relative">
      <div
        class="flex h-24 w-24 items-center justify-center overflow-hidden rounded-full border-4
          border-glass-specular bg-primary-container font-headline text-display-lg
          text-on-primary-container shadow-lg"
      >
        {#if profile.avatar}
          <img src={profile.avatar} alt="" class="h-full w-full object-cover" />
        {:else}
          <span aria-hidden="true">YO</span>
        {/if}
      </div>
      <button
        type="button"
        aria-label="Cambiar foto de perfil"
        title="Cámbiala desde tu teléfono"
        onclick={onphoto}
        class="absolute bottom-0 right-0 inline-flex h-8 w-8 items-center justify-center
          rounded-full border-2 border-surface-container-lowest bg-primary text-on-primary
          shadow-sm transition-transform duration-state-change active:scale-95"
      >
        <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.camera} />
        </svg>
      </button>
    </div>
    <div>
      <p class="font-headline text-headline-md text-on-surface">{profile.name || 'Tu perfil'}</p>
      {#if demo}
        <p class="mt-0.5 text-body-sm text-primary">Disponible · En línea</p>
      {/if}
      <p class="mt-0.5 text-body-sm text-on-surface-variant">Cámbiala desde tu teléfono</p>
    </div>
  </div>

  <div class="flex flex-col gap-gutter-xs">
    <button type="button" aria-current="page" class={linkClass(true)}>
      <svg class="h-5 w-5 shrink-0 text-on-surface" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.person} />
      </svg>
      <span class="font-title text-title-md text-on-surface">Información personal</span>
    </button>
    <button
      type="button"
      disabled
      title="Próximamente"
      aria-label="Dispositivos vinculados (próximamente)"
      class={linkClass(false)}
    >
      <svg class="h-5 w-5 shrink-0 text-on-surface-variant" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.devices} />
      </svg>
      <span class="truncate font-title text-title-md text-on-surface">Dispositivos vinculados</span>
    </button>
    <button type="button" onclick={onopenqr} class={linkClass(false)}>
      <svg class="h-5 w-5 shrink-0 text-on-surface-variant" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.qr} />
      </svg>
      <span class="font-title text-title-md text-on-surface">Mi código QR</span>
    </button>
  </div>
</aside>
