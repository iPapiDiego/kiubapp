<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { closeViewer, mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import { portalToShell } from '../../../scripts/portal';
  import { viewerImageSize } from '../../../scripts/conversation-viewer';
  import { cycleFocusIndex } from '../../../scripts/menu-navigation';
  import {
    cancelViewerMotion, leaveViewer, trackViewerOrigin, viewerImage, viewerOverlay,
  } from '../../../scripts/viewer-motion';
  import ViewerNav from '../info/ViewerNav.svelte';
  import Icon from '../../ui/Icon.svelte';

  let dialogEl = $state<HTMLDivElement | null>(null);
  let closeButton = $state<HTMLButtonElement | null>(null);
  let imageEl = $state<HTMLImageElement | null>(null);
  let failed = $state(false);
  let natural = $state<{ width: number; height: number } | null>(null);
  let viewport = $state({ width: 1200, height: 800 });
  /** Se queda donde nace el visor: si esa vista deja de verse, el visor se cierra. */
  let anchor = $state<HTMLDivElement | null>(null);
  let opener: HTMLElement | null = null;
  let open = false;
  let overlayEl: HTMLDivElement | null = null;

  trackViewerOrigin();

  // Antes de que el DOM quite el visor: la foto aún se puede medir para que vuelva.
  $effect.pre(() => {
    if (mediaUi.viewer) return;
    untrack(() => {
      if (!open) return;
      if (anchor?.parentElement?.getClientRects().length) leaveViewer(overlayEl);
      else cancelViewerMotion();
    });
  });

  function syncViewport(): void {
    if (typeof window === 'undefined') return;
    viewport = { width: window.innerWidth, height: window.innerHeight };
  }

  const fit = $derived.by(() => {
    const viewer = mediaUi.viewer;
    if (!viewer) return null;
    const minWidth = viewer.minWidth ?? 0;
    const minHeight = viewer.minHeight ?? 0;
    if (natural) {
      return viewerImageSize(
        natural.width,
        natural.height,
        minWidth,
        minHeight,
        viewport.width,
        viewport.height,
      );
    }
    if (minWidth > 0 && minHeight > 0) {
      return viewerImageSize(minWidth, minHeight, minWidth, minHeight, viewport.width, viewport.height);
    }
    return null;
  });
  const imageStyle = $derived(
    fit ? `width: ${fit.width}px; height: ${fit.height}px;` : undefined,
  );

  $effect(() => {
    const viewer = mediaUi.viewer;
    if (viewer) {
      failed = false;
      natural = null;
      syncViewport();
      if (!open) {
        open = true;
        opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        void tick().then(() => {
          if (!open) return;
          (closeButton ?? dialogEl)?.focus({ preventScroll: true });
          if (imageEl?.complete && imageEl.naturalWidth > 0) {
            natural = { width: imageEl.naturalWidth, height: imageEl.naturalHeight };
          }
        });
      }
      return;
    }
    if (!open) return;
    open = false;
    const target = opener;
    opener = null;
    void tick().then(() => {
      if (!open && target?.isConnected) target.focus({ preventScroll: true });
    });
  });

  $effect(() => {
    const onView = (): void => {
      void tick().then(() => {
        if (mediaUi.viewer && anchor?.parentElement?.getClientRects().length === 0) closeViewer();
      });
    };
    window.addEventListener('shell-view-changed', onView);
    window.addEventListener('shell-lock-changed', closeViewer);
    return () => {
      window.removeEventListener('shell-view-changed', onView);
      window.removeEventListener('shell-lock-changed', closeViewer);
    };
  });

  function focusables(): HTMLElement[] {
    if (!dialogEl) return [];
    return [
      ...dialogEl.querySelectorAll<HTMLElement>(
        'button:not(:disabled), video[controls], [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ),
    ].filter((element) => element.getClientRects().length > 0);
  }

  function onKey(event: KeyboardEvent): void {
    if (!mediaUi.viewer) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeViewer();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = focusables();
    if (items.length === 0) {
      event.preventDefault();
      dialogEl?.focus({ preventScroll: true });
      return;
    }
    const current = items.indexOf(document.activeElement as HTMLElement);
    const next = cycleFocusIndex(current, items.length, event.shiftKey);
    event.preventDefault();
    if (next !== null) items[next]?.focus({ preventScroll: true });
  }

  function imageLoaded(): void {
    if (!imageEl || imageEl.naturalWidth <= 0 || imageEl.naturalHeight <= 0) return;
    natural = { width: imageEl.naturalWidth, height: imageEl.naturalHeight };
  }

  function imageFailed(): void {
    failed = true;
  }
</script>

<svelte:window onkeydown={onKey} onresize={syncViewport} />

<!-- El envoltorio `contents` queda en su sitio; solo el visor viaja a la raíz. -->
<div bind:this={anchor} class="contents">
  {#if mediaUi.viewer}
    <div bind:this={overlayEl} use:portalToShell use:viewerOverlay
      class="viewer-overlay fixed inset-0 z-50 flex items-center justify-center p-page-margin">
      <button
        type="button"
        tabindex="-1"
        aria-label="Cerrar visor"
        class="absolute inset-0 cursor-default bg-scrim/70 backdrop-blur-md"
        onclick={closeViewer}
      ></button>
      <div
        bind:this={dialogEl}
        role="dialog"
        aria-modal="true"
        aria-label={mediaUi.viewer.alt || 'Visor de imagen'}
        tabindex="-1"
        class="glass-menu relative flex max-h-full max-w-full flex-col items-center gap-gutter-sm
          rounded-2xl p-gutter-md"
      >
        <button
          bind:this={closeButton}
          type="button"
          aria-label="Cerrar visor"
          title="Cerrar visor"
          onclick={closeViewer}
          class="absolute -right-3 -top-3 inline-flex h-9 w-9 items-center justify-center
            rounded-full border border-glass-specular/90 glass-tint text-on-surface
            shadow-md hover:bg-surface-container-high"
        >
          <Icon name="close" class="h-5 w-5" />
        </button>
        {#if failed}
          <div
            role="alert"
            class="flex h-48 w-72 max-w-[80vw] flex-col items-center justify-center gap-gutter-xs
              rounded-xl border border-glass-specular/80 glass-tint [--glass-tint-o:60%]
              p-gutter-md text-center"
          >
            <span class="font-body text-body-sm text-error">No se pudo mostrar {mediaUi.viewer.mime.startsWith('video/') ? 'el vídeo' : 'la imagen'}</span>
          </div>
        {:else if mediaUi.viewer.mime.startsWith('video/')}
          <!-- svelte-ignore a11y_media_has_caption -->
          <video src={mediaUi.viewer.url} controls autoplay playsinline aria-label={mediaUi.viewer.alt}
            onerror={imageFailed} class="max-h-[75vh] max-w-full rounded-xl bg-scrim"></video>
        {:else}
          <img
            bind:this={imageEl}
            use:viewerImage={mediaUi.viewer.url}
            src={mediaUi.viewer.url}
            alt={mediaUi.viewer.alt}
            onload={imageLoaded}
            onerror={imageFailed}
            style={imageStyle}
            class="rounded-xl object-contain"
          />
        {/if}
        <p class="max-w-md truncate font-body text-body-sm text-on-surface-variant">
          {mediaUi.viewer.alt}
        </p>
        <ViewerNav />
      </div>
    </div>
  {/if}
</div>
