<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { detectPlatform, isTauriRuntime } from '../../../lib/platform';
  import { waDocumentPreview } from '../../../lib/tauri/wa';
  import { onAccountChange } from '../../../scripts/account-reset';
  import {
    formatFileSize, loadThumbnail, openDocumentSafely, saveMediaAs,
  } from '../../../scripts/conversation-media';
  import { mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import DocumentBadge from './DocumentBadge.svelte';
  import {
    canOpenDocument, canRequestDocumentPreview, documentType, splitFileName,
  } from './document-card';

  interface Props {
    message: Message;
  }
  let { message }: Props = $props();

  const native = isTauriRuntime();
  const platform = detectPlatform();
  const media = $derived(message.media);
  const name = $derived(media?.file_name || 'Documento');
  const nameParts = $derived(splitFileName(name));
  const type = $derived(documentType(media?.mime, name));
  const openable = $derived(canOpenDocument(media?.mime, name));
  const previewable = $derived(canRequestDocumentPreview({
    native, platform, viewOnce: message.view_once,
  }));
  const size = $derived(formatFileSize(media?.size ?? 0));
  const progress = $derived(mediaUi.progress[message.id] ?? null);

  let busy = $state<'open' | 'save' | null>(null);
  let failed = $state<'open' | 'save' | null>(null);
  let thumb = $state<string | null>(null);
  let preview = $state<string | null>(null);
  let previewing = $state(false);
  const visual = $derived(preview ?? (media?.has_thumb ? thumb : null));

  async function run(action: 'open' | 'save'): Promise<void> {
    if (busy) return;
    failed = null;
    busy = action;
    try {
      if (action === 'open') await openDocumentSafely(native, message);
      else await saveMediaAs(native, message);
    } catch {
      failed = action;
    } finally {
      busy = null;
    }
  }

  async function loadPreview(): Promise<void> {
    if (previewing || !previewable) return;
    previewing = true;
    try {
      const result = await waDocumentPreview(message.chat_jid, message.id, true);
      if (typeof result?.url === 'string' && result.url) preview = result.url;
    } catch {
      // Si falla, queda la insignia sin error visible.
    } finally {
      previewing = false;
    }
  }

  function visualFailed(): void {
    if (preview) preview = null;
    else thumb = null;
  }

  // Miniatura que ya traía el mensaje (sin descargar nada).
  $effect(() => {
    const id = message.id;
    const has = Boolean(media?.has_thumb);
    if (!has) {
      thumb = null;
      return;
    }
    let alive = true;
    void loadThumbnail(native, message, `document:${id}`).then((value) => {
      if (alive && value) thumb = value;
    });
    return () => { alive = false; };
  });

  // Vista previa QuickLook: automática solo desde la caché o un archivo ya
  // descargado; nunca descarga sola. Al pulsar «Vista previa» sí puede descargar.
  $effect(() => {
    const chatJid = message.chat_jid;
    const id = message.id;
    const allowed = previewable && Boolean(media);
    let alive = true;
    preview = null;
    previewing = false;
    if (!allowed) return;
    void waDocumentPreview(chatJid, id, false).then((result) => {
      if (alive && !preview && typeof result?.url === 'string' && result.url) preview = result.url;
    }).catch(() => {});
    const clearPreview = (): void => {
      preview = null;
      previewing = false;
    };
    const onLock = (event: Event): void => {
      if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) clearPreview();
    };
    const onCacheCleared = (): void => {
      preview = null;
      thumb = null;
    };
    const stopAccount = onAccountChange((change) => {
      if (change.type === 'reset') {
        clearPreview();
        thumb = null;
      }
    });
    window.addEventListener('shell-lock-changed', onLock);
    window.addEventListener('wa-media-cache-cleared', onCacheCleared);
    return () => {
      alive = false;
      stopAccount();
      window.removeEventListener('shell-lock-changed', onLock);
      window.removeEventListener('wa-media-cache-cleared', onCacheCleared);
    };
  });
</script>

<div class="flex w-full min-w-0 max-w-[320px] flex-col gap-gutter-xs">
  {#if visual}
    <div
      class="document-preview overflow-hidden rounded-lg border border-glass-specular/70 glass-tint
        [--glass-tint-o:55%] bg-surface-container-high"
    >
      <img
        src={visual}
        data-private
        alt={`Vista previa de ${name}`}
        class="block h-36 w-full object-cover object-top"
        onerror={visualFailed}
      />
    </div>
  {/if}
  <div
    class="flex min-w-0 items-start gap-gutter-sm rounded-xl border border-glass-specular/80
      glass-tint [--glass-tint-o:55%] px-gutter-sm py-gutter-sm"
  >
    <DocumentBadge kind={type.kind} initials={type.initials} label={type.label} />
    <div class="flex min-w-0 flex-1 flex-col gap-0.5">
      <span
        data-private
        class="line-clamp-2 [overflow-wrap:anywhere] font-label text-label-md text-on-surface"
        title={name}
      >
        <span>{nameParts[0]}</span><span class="shrink-0">{nameParts[1]}</span>
      </span>
      <span data-private class="font-body text-body-sm text-on-surface-variant">
        {type.label} · {size}{#if busy || previewing} · {progress?.percent ?? 0}%{/if}
      </span>
    </div>
  </div>
  <div class="flex flex-wrap items-center gap-gutter-xs">
    {#if openable}
      <button
        type="button"
        aria-label={`Abrir ${name}`}
        disabled={busy !== null}
        onclick={() => void run('open')}
        class="rounded-full border border-glass-specular/80 glass-tint [--glass-tint-o:75%]
          px-gutter-md py-gutter-xs font-label text-label-sm text-primary
          hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2
          focus-visible:outline-primary disabled:opacity-60"
      >Abrir</button>
    {/if}
    {#if previewable}
      <button
        type="button"
        aria-label={`Vista previa de ${name}`}
        aria-busy={previewing}
        disabled={previewing || busy !== null}
        onclick={() => void loadPreview()}
        class="rounded-full border border-glass-specular/80 glass-tint [--glass-tint-o:75%]
          px-gutter-md py-gutter-xs font-label text-label-sm text-on-surface
          hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2
          focus-visible:outline-primary disabled:opacity-60"
      >{previewing ? 'Cargando vista previa…' : 'Vista previa'}</button>
    {/if}
    <button
      type="button"
      aria-label={`Guardar ${name} como`}
      disabled={busy !== null}
      onclick={() => void run('save')}
      class="rounded-full border border-glass-specular/80 glass-tint [--glass-tint-o:75%]
        px-gutter-md py-gutter-xs font-label text-label-sm text-on-surface
        hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2
        focus-visible:outline-primary disabled:opacity-60"
    >Guardar como</button>
  </div>
  {#if failed}
    <div class="flex items-center gap-gutter-sm">
      <span role="alert" class="font-body text-body-sm text-error">
        {failed === 'save' ? 'No se pudo guardar el documento' : 'No se pudo abrir el documento'}
      </span>
      <button
        type="button"
        onclick={() => void run(failed ?? 'open')}
        class="rounded-full border border-glass-specular/80 glass-tint
          px-gutter-sm py-0.5 font-label text-label-sm text-primary hover:bg-surface-container-high
          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >Reintentar</button>
    </div>
  {/if}
</div>
