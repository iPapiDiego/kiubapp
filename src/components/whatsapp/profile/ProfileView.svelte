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
  import { accountGeneration, onAccountChange } from '../../../scripts/account-reset';
  import { watchSectionData } from '../../../scripts/section-lifecycle';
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
  let loadSeq = 0;
  /** Cambia al vaciar la vista; lo pedido antes ya no puede escribir en ella. */
  let epoch = 0;

  function release(): void {
    loadSeq += 1;
    epoch += 1;
    applyProfile({ ...EMPTY });
    editing = null;
    loading = true;
    saving = false;
    status = '';
    error = '';
    qrOpen = false;
    qrPng = null;
    qrBusy = false;
    qrFeedback = '';
    qrError = '';
  }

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

  let refreshing = false;
  async function refresh(force: boolean, keepDraft: boolean): Promise<void> {
    if (refreshing) return;
    refreshing = true;
    const seq = ++loadSeq;
    const generation = accountGeneration();
    const current = (): boolean =>
      mounted && seq === loadSeq && generation === accountGeneration() && isShellReady();
    try {
      const next = await retryUntil(() => loadProfile(force), {
        isCancelled: () => !mounted || seq !== loadSeq || !isShellReady(),
        maxAttempts: 2,
      });
      if (!current()) return;
      error = '';
      if (keepDraft && editing) profile = next;
      else applyProfile(next);
    } catch {
      if (current()) error = 'No se pudo cargar el perfil.';
    } finally {
      refreshing = false;
      if (current()) loading = false;
    }
  }

  onMount(() => {
    mounted = true;
    const life = watchSectionData({
      section: 'profile',
      release,
      unload: () => {
        loadSeq += 1;
        applyProfile({ ...EMPTY });
        loading = true;
        error = '';
      },
      busy: () => editing !== null || saving || qrOpen || qrBusy,
      restore: () => refresh(true, false),
    });
    const stopAccount = onAccountChange((change) => {
      if (change.type === 'reset') release();
    });
    const stopReady = whenShellReady(() => {
      void refresh(true, false);
    });
    const stopUpdates = onProfileUpdate(() => {
      if (!saving && !life.isReleased()) void refresh(true, editing !== null);
    });
    const onState = (event: Event): void => {
      const state = (event as CustomEvent<{ state?: unknown }>).detail?.state;
      if (state === 'connected' && mounted && !life.isReleased() && isShellReady()) {
        void refresh(true, editing !== null);
      }
    };
    window.addEventListener('wa-state-change', onState);
    return () => {
      mounted = false;
      life.stop();
      stopAccount();
      stopReady();
      stopUpdates();
      window.removeEventListener('wa-state-change', onState);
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

  async function save(): Promise<void> {
    if (!canSave) return;
    saving = true;
    status = '';
    error = '';
    const nameChanged = draftName !== profile.name;
    const aboutChanged = draftAbout !== profile.about;
    const name = draftName;
    const about = draftAbout;
    const started = epoch;
    // Una lectura pedida antes de guardar no puede pisar lo guardado.
    loadSeq += 1;
    loading = false;
    try {
      if (nameChanged) {
        const ok = await saveProfileField('name', name);
        if (started !== epoch) return;
        if (!ok) {
          status = 'Cambio cancelado.';
          return;
        }
        profile = { ...profile, name };
      }
      if (aboutChanged) {
        const ok = await saveProfileField('about', about);
        if (started !== epoch) return;
        if (!ok) {
          status = 'Cambio cancelado.';
          return;
        }
        profile = { ...profile, about };
      }
      editing = null;
      status = 'Perfil actualizado.';
    } catch {
      if (started === epoch) error = 'No se pudo actualizar el perfil. Inténtalo de nuevo.';
    } finally {
      if (started === epoch) saving = false;
    }
  }

  async function openQr(): Promise<void> {
    qrOpen = true;
    qrPng = null;
    qrError = '';
    qrFeedback = '';
    qrBusy = true;
    const started = epoch;
    try {
      const png = await loadProfileQr(false);
      if (started === epoch) qrPng = png;
    } catch {
      if (started === epoch) qrError = 'No se pudo generar el código QR.';
    } finally {
      if (started === epoch) qrBusy = false;
    }
  }

  async function revokeQr(): Promise<void> {
    if (qrBusy) return;
    qrBusy = true;
    qrFeedback = '';
    qrError = '';
    const started = epoch;
    try {
      const png = await loadProfileQr(true);
      if (started !== epoch) return;
      qrPng = png;
      qrFeedback = 'Código QR renovado.';
    } catch (err) {
      if (started !== epoch) return;
      if (err instanceof Error && err.message === 'cancelled') qrFeedback = 'Operación cancelada.';
      else qrError = 'No se pudo renovar el código QR.';
    } finally {
      if (started === epoch) qrBusy = false;
    }
  }
</script>

<div class="grid h-full min-h-0 grid-cols-[clamp(240px,28vw,340px)_minmax(0,1fr)]">
  <ProfileAside {profile} {demo} onopenqr={openQr} />
  {#if loading}
    <main class="glass-main flex h-full items-center justify-center">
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
      onretry={() => void refresh(true, editing !== null)}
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
