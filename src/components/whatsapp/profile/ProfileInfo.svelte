<script lang="ts">
  import type { WaProfile } from '../../../types/wa';
  import type { ProfileField } from '../../../scripts/profile-logic';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    profile: WaProfile;
    draftName: string;
    draftAbout: string;
    editing: ProfileField | null;
    nameError: string;
    aboutError: string;
    saving: boolean;
    canSave: boolean;
    status: string;
    error: string;
    onedit: (field: ProfileField) => void;
    oncancel: (field: ProfileField) => void;
    onsave: () => void;
    onretry?: () => void;
    demo?: boolean;
  }

  let {
    profile,
    draftName = $bindable(),
    draftAbout = $bindable(),
    editing,
    nameError,
    aboutError,
    saving,
    canSave,
    status,
    error,
    onedit,
    oncancel,
    onsave,
    onretry,
    demo = false,
  }: Props = $props();

  const CARD = 'glass-card flex items-center justify-between gap-gutter-md rounded-2xl p-gutter-lg';
  const EDIT_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center '
    + 'rounded-full text-on-surface transition-colors duration-state-change';
  const CANCEL_BUTTON = 'glass-button shrink-0 rounded-full px-gutter-md py-gutter-xs '
    + 'font-label text-label-md text-on-surface';
  const INPUT = 'glass-field mt-gutter-xs w-full rounded-lg px-gutter-md py-gutter-xs '
    + 'font-title text-title-lg text-on-surface';

  let nameEl = $state<HTMLInputElement | null>(null);
  let aboutEl = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (editing === 'name' && nameEl) nameEl.focus();
    if (editing === 'about' && aboutEl) aboutEl.focus();
  });

  function submitField(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
      event.preventDefault();
      if (canSave) onsave();
    } else if (event.key === 'Escape' && editing) {
      event.preventDefault();
      oncancel(editing);
    }
  }
</script>

<main class="glass-main flex h-full min-h-0 min-w-0 flex-col">
  <header
    data-window-corner
    class="glass-bar flex items-center justify-between gap-gutter-md border-b
      border-glass-specular/60 px-gutter-xl py-gutter-lg"
  >
    <div class="min-w-0">
      <h2 class="font-headline text-headline-md text-on-surface">Información personal</h2>
      <p class="text-body-sm text-on-surface-variant">Así te ven tus contactos</p>
    </div>
    <button
      type="button"
      onclick={onsave}
      disabled={!canSave}
      class="inline-flex shrink-0 items-center gap-gutter-xs rounded-full bg-primary
        px-gutter-lg py-gutter-xs font-label text-label-md text-on-primary shadow-sm
        transition-opacity hover:opacity-95 disabled:opacity-50"
    >
      <Icon name="check" class="h-4 w-4" />
      <span>{saving ? 'Guardando…' : 'Guardar'}</span>
    </button>
  </header>

  <div class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-lg overflow-y-auto p-gutter-xl">
    {#if error}
      <p role="alert" data-private class="flex items-center justify-between gap-gutter-sm rounded-xl border border-error bg-error-container/40 px-gutter-md py-gutter-sm text-body-sm text-error">
        <span>{error}</span>
        {#if onretry}
          <button type="button" onclick={onretry} aria-label="Reintentar"
            class="min-h-9 shrink-0 rounded-full px-gutter-sm font-label text-label-sm text-primary hover:underline
              focus-visible:outline-2 focus-visible:outline-primary">Reintentar</button>
        {/if}
      </p>
    {/if}
    {#if status}
      <p
        role="status"
        aria-live="polite"
        data-private
        class="glass-field rounded-xl px-gutter-md py-gutter-sm text-body-sm text-primary"
      >
        {status}
      </p>
    {/if}

    <section class={CARD}>
      <div class="min-w-0 flex-1">
        <label for="profile-name-input" class="block font-label text-label-md text-primary">
          Tu nombre
        </label>
        {#if editing === 'name'}
          <input
            id="profile-name-input"
            bind:this={nameEl}
            bind:value={draftName}
            type="text"
            maxlength="25"
            aria-invalid={Boolean(nameError)}
            aria-describedby="profile-name-error"
            onkeydown={submitField}
            class={INPUT}
          />
          <div class="mt-gutter-xs flex items-start justify-between gap-gutter-sm">
            <p id="profile-name-error" class="text-body-sm text-error">{nameError}</p>
            <button type="button" onclick={() => oncancel('name')} class={CANCEL_BUTTON}>
              Cancelar
            </button>
          </div>
        {:else}
          <p data-private class="font-title text-title-lg text-on-surface">{profile.name}</p>
          <p class="text-body-sm text-on-surface-variant">
            Este nombre será visible para tus contactos de WhatsApp.
          </p>
        {/if}
      </div>
      {#if editing !== 'name'}
        <button
          type="button"
          aria-label="Editar nombre"
          title="Editar nombre"
          onclick={() => onedit('name')}
          class={EDIT_BUTTON}
        >
          <Icon name="edit" class="h-[18px] w-[18px]" />
        </button>
      {/if}
    </section>

    <section class={CARD}>
      <div class="min-w-0 flex-1">
        <label for="profile-about-input" class="block font-label text-label-md text-primary">
          Información
        </label>
        {#if editing === 'about'}
          <input
            id="profile-about-input"
            bind:this={aboutEl}
            bind:value={draftAbout}
            type="text"
            maxlength="139"
            aria-invalid={Boolean(aboutError)}
            aria-describedby="profile-about-error"
            onkeydown={submitField}
            class={INPUT}
          />
          <div class="mt-gutter-xs flex items-start justify-between gap-gutter-sm">
            <p id="profile-about-error" class="text-body-sm text-error">{aboutError}</p>
            <button type="button" onclick={() => oncancel('about')} class={CANCEL_BUTTON}>
              Cancelar
            </button>
          </div>
        {:else if profile.about}
          <p data-private class="break-words font-title text-title-lg text-on-surface">{profile.about}</p>
        {:else}
          <button
            type="button"
            onclick={() => onedit('about')}
            class="inline-flex min-h-9 items-center rounded-lg font-title text-title-lg
              text-on-surface-variant underline-offset-2 transition-colors hover:text-on-surface
              hover:underline focus-visible:outline-primary"
          >Añade tu info</button>
        {/if}
      </div>
      {#if editing !== 'about'}
        <button
          type="button"
          aria-label="Editar info"
          title="Editar info"
          onclick={() => onedit('about')}
          class={EDIT_BUTTON}
        >
          <Icon name="edit" class="h-[18px] w-[18px]" />
        </button>
      {/if}
    </section>

    <section class={CARD}>
      <div class="min-w-0">
        <p class="font-label text-label-md text-primary">Teléfono</p>
        <p data-private class="font-body text-title-lg tabular-nums text-on-surface">{profile.phone_formatted}</p>
      </div>
      {#if demo}
        <span
          class="shrink-0 rounded-full bg-secondary-container px-gutter-md py-gutter-xs
            font-label text-label-md text-primary"
          >Verificado</span
        >
      {/if}
    </section>
  </div>
</main>
