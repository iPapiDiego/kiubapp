<script lang="ts">
  import type { WaProfile } from '../../../types/wa';
  import type { ProfileField } from '../../../scripts/profile-logic';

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
    demo = false,
  }: Props = $props();

  const ICON = {
    check: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
    edit: 'M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 '
      + '0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z',
  };
  const CARD = 'flex items-center justify-between gap-gutter-md rounded-2xl border '
    + 'border-glass-specular/90 bg-surface-container-lowest/65 p-gutter-lg shadow-sm '
    + 'backdrop-blur-xl';
  const EDIT_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'border border-glass-specular/85 bg-surface-container-lowest/60 text-on-surface shadow-sm '
    + 'backdrop-blur-xl transition-colors duration-state-change hover:bg-surface-container-high';
  const INPUT = 'mt-gutter-xs w-full rounded-lg border border-outline bg-surface-container-low '
    + 'px-gutter-md py-gutter-xs font-title text-title-lg text-on-surface';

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

<main class="flex h-full min-h-0 min-w-0 flex-col bg-surface-container-lowest/20 backdrop-blur-md">
  <header
    class="flex items-center justify-between gap-gutter-md border-b border-glass-specular/60
      bg-surface-container-lowest/45 px-gutter-xl py-gutter-lg backdrop-blur-xl"
  >
    <div class="min-w-0">
      <h2 class="font-headline text-headline-md text-on-surface">Información personal</h2>
      <p class="truncate text-body-sm text-on-surface-variant">
        Visible para tus contactos según tu configuración de privacidad
      </p>
    </div>
    <button
      type="button"
      onclick={onsave}
      disabled={!canSave}
      class="inline-flex shrink-0 items-center gap-gutter-xs rounded-full bg-primary
        px-gutter-lg py-gutter-xs font-label text-label-md text-on-primary shadow-sm
        transition-opacity hover:opacity-95 disabled:opacity-50"
    >
      <svg class="h-4 w-4" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d={ICON.check} />
      </svg>
      <span>{saving ? 'Guardando…' : 'Guardar'}</span>
    </button>
  </header>

  <div class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-lg overflow-y-auto p-gutter-xl">
    {#if error}
      <p role="alert" class="rounded-xl border border-error bg-error-container/40 px-gutter-md py-gutter-sm text-body-sm text-error">
        {error}
      </p>
    {/if}
    {#if status}
      <p
        role="status"
        aria-live="polite"
        class="rounded-xl border border-glass-specular/80 bg-surface-container-lowest/60
          px-gutter-md py-gutter-sm text-body-sm text-primary shadow-sm"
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
            <button type="button" onclick={() => oncancel('name')}
              class="shrink-0 rounded-full border border-outline px-gutter-md py-gutter-xs
                font-label text-label-md text-on-surface hover:bg-surface-container-high">
              Cancelar
            </button>
          </div>
        {:else}
          <p class="font-title text-title-lg text-on-surface">{profile.name}</p>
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
          <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.edit} />
          </svg>
        </button>
      {/if}
    </section>

    <section class={CARD}>
      <div class="min-w-0 flex-1">
        <label for="profile-about-input" class="block font-label text-label-md text-primary">
          Info.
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
            <button type="button" onclick={() => oncancel('about')}
              class="shrink-0 rounded-full border border-outline px-gutter-md py-gutter-xs
                font-label text-label-md text-on-surface hover:bg-surface-container-high">
              Cancelar
            </button>
          </div>
        {:else}
          <p class="break-words font-title text-title-lg text-on-surface">
            {profile.about || 'Sin información'}
          </p>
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
          <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={ICON.edit} />
          </svg>
        </button>
      {/if}
    </section>

    <section class={CARD}>
      <div class="min-w-0">
        <p class="font-label text-label-md text-primary">Teléfono</p>
        <p class="font-title text-title-lg text-on-surface">{profile.phone_formatted}</p>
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
