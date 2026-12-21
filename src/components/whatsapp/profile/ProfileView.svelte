<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import type { WaProfile } from '../../../types/wa';
  import type { ProfileField } from '../../../scripts/profile-logic';
  import {
    profileAboutError,
    profileChanged,
    profileDraft,
    profileNameError,
  } from '../../../scripts/profile-logic';
  import {
    loadProfile,
    loadProfileQr,
    onProfileUpdate,
    saveProfileField,
    whenShellReady,
  } from '../../../scripts/f5-data';
  import { isShellReady } from '../../../scripts/media-data';
  import { retryUntil } from '../../../scripts/retry';
  import ProfileAside from './ProfileAside.svelte';
  import ProfileInfo from './ProfileInfo.svelte';
  import ProfileQrDialog from './ProfileQrDialog.svelte';

  const EMPTY: WaProfile = { name: '', about: '', phone_formatted: '', avatar: null };
  const demo = !isTauriRuntime();

  let profile = $state<WaProfile>({ ...EMPTY });
  let draftName = $state('');
  let draftAbout = $state('');
  let editing = $state<ProfileField | null>(null);
  let loading = $state(true);
  let saving = $state(false);
  let status = $state('');
  let error = $state('');
  let qrOpen = $state(false);
  let qrPng = $state<string | null>(null);
  let qrBusy = $state(false);
  let qrFeedback = $state('');
  let qrError = $state('');
  let mounted = false;

  const nameError = $derived(profileNameError(draftName));
  const aboutError = $derived(profileAboutError(draftAbout));
  const canSave = $derived(
    !saving && profileChanged(profile, draftName, draftAbout) && !nameError && !aboutError,
  );

  function applyProfile(next: WaProfile): void {
    profile = next;
    const draft = profileDraft(next);
    draftName = draft.name;
    draftAbout = draft.about;
  }

  async function refresh(force: boolean, keepDraft: boolean): Promise<void> {
    try {
      const next = await retryUntil(() => loadProfile(force), {
        isCancelled: () => !mounted || !isShellReady(),
      });
      if (!mounted) return;
      error = '';
      if (keepDraft && editing) profile = next;
      else applyProfile(next);
    } catch {
      if (mounted && isShellReady()) error = 'No se pudo cargar el perfil.';
    } finally {
      if (mounted && isShellReady()) loading = false;
    }
  }

  onMount(() => {
    let active = true;
    mounted = true;
    const stopReady = whenShellReady(() => {
      void refresh(true, false).then(() => {
        if (!active) return;
      });
    });
    const stopUpdates = onProfileUpdate(() => {
      if (!saving) void refresh(true, editing !== null);
    });
    return () => {
      active = false;
      mounted = false;
      stopReady();
      stopUpdates();
    };
  });

  function startEdit(field: ProfileField): void {
    editing = field;
    status = '';
    error = '';
  }

  function cancelEdit(field: ProfileField): void {
    if (field === 'name') draftName = profile.name;
    else draftAbout = profile.about;
    editing = null;
    error = '';
  }

  function photoHint(): void {
    status = 'Cámbiala desde tu teléfono.';
  }

  async function save(): Promise<void> {
    if (!canSave) return;
    saving = true;
    status = '';
    error = '';
    const nameChanged = draftName !== profile.name;
    const aboutChanged = draftAbout !== profile.about;
    try {
      if (nameChanged) {
        const ok = await saveProfileField('name', draftName);
        if (!ok) {
          status = 'Cambio cancelado.';
          return;
        }
        profile = { ...profile, name: draftName };
      }
      if (aboutChanged) {
        const ok = await saveProfileField('about', draftAbout);
        if (!ok) {
          status = 'Cambio cancelado.';
          return;
        }
        profile = { ...profile, about: draftAbout };
      }
      editing = null;
      status = 'Perfil actualizado.';
    } catch {
      error = 'No se pudo actualizar el perfil. Inténtalo de nuevo.';
    } finally {
      saving = false;
    }
  }

  async function openQr(): Promise<void> {
    qrOpen = true;
    qrPng = null;
    qrError = '';
    qrFeedback = '';
    qrBusy = true;
    try {
      qrPng = await loadProfileQr(false);
    } catch {
      qrError = 'No se pudo generar el código QR.';
    } finally {
      qrBusy = false;
    }
  }

  async function revokeQr(): Promise<void> {
    if (qrBusy) return;
    qrBusy = true;
    qrFeedback = '';
    qrError = '';
    try {
      qrPng = await loadProfileQr(true);
      qrFeedback = 'Código QR renovado.';
    } catch (err) {
      if (err instanceof Error && err.message === 'cancelled') qrFeedback = 'Operación cancelada.';
      else qrError = 'No se pudo renovar el código QR.';
    } finally {
      qrBusy = false;
    }
  }
</script>

<div class="grid h-full min-h-0 grid-cols-[340px_minmax(0,1fr)]">
  <ProfileAside {profile} {demo} onopenqr={openQr} onphoto={photoHint} />
  {#if loading}
    <main class="flex h-full items-center justify-center bg-surface-container-lowest/20 backdrop-blur-md">
      <p class="text-body-sm text-on-surface-variant">Cargando perfil…</p>
    </main>
  {:else}
    <ProfileInfo
      {profile}
      bind:draftName
      bind:draftAbout
      {editing}
      {nameError}
      {aboutError}
      {saving}
      {canSave}
      {status}
      {error}
      {demo}
      onedit={startEdit}
      oncancel={cancelEdit}
      onsave={save}
    />
  {/if}
</div>

<ProfileQrDialog
  open={qrOpen}
  png={qrPng}
  busy={qrBusy}
  feedback={qrFeedback}
  error={qrError}
  onrevoke={revokeQr}
  onclose={() => {
    qrOpen = false;
  }}
/>
