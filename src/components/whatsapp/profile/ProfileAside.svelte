<script lang="ts">
  import type { WaProfile } from '../../../types/wa';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    profile: WaProfile;
    demo?: boolean;
    onopenqr: () => void;
    onphoto: () => void;
  }

  let { profile, demo = false, onopenqr, onphoto }: Props = $props();

  const ICON_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center '
    + 'rounded-full text-on-surface transition-colors duration-state-change';

  function linkClass(active: boolean): string {
    const base = 'flex w-full items-center gap-gutter-md rounded-lg border p-gutter-md text-left '
      + 'transition-colors duration-state-change';
    if (active) return `${base} glass-row-active`;
    return `${base} border-transparent hover:border-glass-specular/70 hover:bg-surface-container-lowest/50 `
      + 'disabled:opacity-50';
  }
</script>

<aside
  aria-label="Resumen de perfil"
  class="glass-panel flex h-full min-h-0 min-w-0 flex-col gap-gutter-lg border-r p-gutter-lg"
>
  <header class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <h1 class="font-headline text-headline-lg text-on-surface">Mi perfil</h1>
    <button type="button" aria-label="Código QR" title="Código QR" onclick={onopenqr} class={ICON_BUTTON}>
      <Icon name="qr_code" class="h-[18px] w-[18px]" />
    </button>
  </header>

  <div
    class="glass-card flex flex-col items-center gap-gutter-md rounded-2xl p-gutter-xl text-center"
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
        <Icon name="photo_camera" class="h-4 w-4" />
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
      <Icon name="person" class="h-5 w-5 shrink-0 text-primary" />
      <span class="font-title text-title-md text-on-surface">Información personal</span>
    </button>
    <button
      type="button"
      disabled
      title="Próximamente"
      aria-label="Dispositivos vinculados (próximamente)"
      class={linkClass(false)}
    >
      <Icon name="devices" class="h-5 w-5 shrink-0 text-on-surface-variant" />
      <span class="truncate font-title text-title-md text-on-surface">Dispositivos vinculados</span>
    </button>
    <button type="button" onclick={onopenqr} class={linkClass(false)}>
      <Icon name="qr_code" class="h-5 w-5 shrink-0 text-on-surface-variant" />
      <span class="font-title text-title-md text-on-surface">Mi código QR</span>
    </button>
  </div>
</aside>
