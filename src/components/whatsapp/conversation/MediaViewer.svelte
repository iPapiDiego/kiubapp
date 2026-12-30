<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { closeViewer, mediaUi } from '../../../scripts/conversation-media-state.svelte';
  import { portalToShell } from '../../../scripts/portal';
  import {
    VIEWER_MAX_HEIGHT_RATIO, VIEWER_MAX_WIDTH_RATIO, viewerImageSize,
  } from '../../../scripts/conversation-viewer';
  import { cycleFocusIndex } from '../../../scripts/menu-navigation';
  import { reducedMotion } from '../../../scripts/message-motion';
  import {
    cancelViewerMotion, leaveViewer, trackViewerOrigin, viewerImage, viewerOverlay,
  } from '../../../scripts/viewer-motion';
  import { ZOOM_STEP } from '../../../scripts/viewer-zoom';
  import { createViewerZoom } from '../../../scripts/viewer-zoom-state.svelte';
  import { viewerZoomInput } from '../../../scripts/viewer-zoom-input';
  import ViewerNav from '../info/ViewerNav.svelte';
  import Icon from '../../ui/Icon.svelte';

  const CONTROL = 'inline-flex h-11 min-w-11 items-center justify-center gap-gutter-xs rounded-full '
    + 'border border-glass-specular/90 glass-tint px-gutter-md text-on-surface shadow-md '
    + 'hover:bg-surface-container-high disabled:cursor-default disabled:opacity-40 '
    + 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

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
  const zoom = createViewerZoom({ reducedMotion });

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
  const isVideo = $derived(mediaUi.viewer?.mime.startsWith('video/') === true);
  const canZoom = $derived(Boolean(mediaUi.viewer) && !isVideo && !failed);
  const maxSize = $derived({
    width: Math.max(1, viewport.width * VIEWER_MAX_WIDTH_RATIO),
    height: Math.max(1, viewport.height * VIEWER_MAX_HEIGHT_RATIO),
  });
  // El escenario es fijo (80vw×70vh) y no cambia con el zoom: la foto se
  // amplía dentro con una transformación, sin mover el pie ni los controles.
  const stageSize = $derived(fit ? maxSize : null);
  const frameStyle = $derived(
    stageSize ? `width: ${stageSize.width}px; height: ${stageSize.height}px;` : undefined,
  );
  const stageStyle = $derived(
    stageSize ? `width: ${stageSize.width}px; height: ${stageSize.height}px;` : undefined,
  );
  const imageStyle = $derived.by(() => {
    const transform = `transform: ${zoom.transform}; transform-origin: center center;`;
    return fit ? `width: ${fit.width}px; height: ${fit.height}px; ${transform}` : transform;
  });
  const stageClass = $derived(
    'relative flex h-full w-full items-center justify-center overflow-hidden touch-none select-none '
    + (zoom.zoomed ? (zoom.dragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-zoom-in'),
  );
  const viewerZoomArgs = $derived({ zoom, source: mediaUi.viewer });

  $effect(() => {
    if (!fit) return;
    zoom.setFrame({
      fit: { width: fit.width, height: fit.height },
      max: { width: maxSize.width, height: maxSize.height },
    });
  });

  $effect(() => {
    const viewer = mediaUi.viewer;
    // Cada foto (o el cierre) vuelve a 1x; el vídeo no tiene zoom.
    zoom.reset();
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

  function stepZoom(direction: 1 | -1): void {
    if (!canZoom) return;
    zoom.zoomBy(direction > 0 ? ZOOM_STEP : 1 / ZOOM_STEP, null, true);
  }

  function onKey(event: KeyboardEvent): void {
    if (!mediaUi.viewer) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeViewer();
      return;
    }
    if (canZoom && !event.defaultPrevented) {
      if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        stepZoom(1);
        return;
      }
      if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        stepZoom(-1);
        return;
      }
      if (event.key === '0') {
        event.preventDefault();
        zoom.reset(true);
        return;
      }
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

  function imageFailed(): void { failed = true; }

  // Pulsar la zona vacía solo cierra a 1x y si no hubo arrastre.
  let press: { id: number; x: number; y: number } | null = null;
  let dragged = false;

  function onOverlayPointerDown(event: PointerEvent): void {
    if (event.button !== 0) return;
    press = { id: event.pointerId, x: event.clientX, y: event.clientY };
    dragged = false;
  }

  function onOverlayPointerMove(event: PointerEvent): void {
    if (!press || event.pointerId !== press.id || dragged) return;
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) dragged = true;
  }

  function onOverlayPointerEnd(event: PointerEvent): void {
    if (press && event.pointerId === press.id) press = null;
  }

  function consumeDrag(): boolean {
    const wasDragged = dragged;
    dragged = false;
    return wasDragged;
  }

  function onBackdropClick(): void {
    const moved = consumeDrag();
    if (isVideo) {
      closeViewer();
      return;
    }
    if (moved || zoom.zoomed) return;
    closeViewer();
  }

  function onStageClick(event: MouseEvent): void {
    const moved = consumeDrag();
    if (event.target !== event.currentTarget) return;
    if (moved || zoom.zoomed) return;
    closeViewer();
  }
</script>

<svelte:window onkeydown={onKey} onresize={syncViewport} />

<!-- El envoltorio `contents` queda en su sitio; solo el visor viaja a la raíz. -->
<div bind:this={anchor} class="contents">
  {#if mediaUi.viewer}
    <div bind:this={overlayEl} use:portalToShell use:viewerOverlay
      class="viewer-overlay fixed inset-0 z-50 flex items-center justify-center p-page-margin"
      onpointerdown={onOverlayPointerDown}
      onpointermove={onOverlayPointerMove}
      onpointerup={onOverlayPointerEnd}
      onpointercancel={onOverlayPointerEnd}>
      <button
        type="button"
        tabindex="-1"
        aria-label="Cerrar visor"
        class="absolute inset-0 cursor-default bg-scrim/70 backdrop-blur-md"
        onclick={onBackdropClick}
      ></button>
      <div
        bind:this={dialogEl}
        role="dialog"
        aria-modal="true"
        aria-label={mediaUi.viewer.alt || 'Visor de imagen'}
        tabindex="-1"
        onclick={onStageClick}
        class="viewer-dialog flex max-h-full max-w-full flex-col items-center gap-gutter-sm
          {isVideo ? 'glass-menu relative rounded-2xl px-gutter-md pb-gutter-md pt-7' : ''}"
      >
        <button
          bind:this={closeButton}
          type="button"
          aria-label="Cerrar visor"
          title="Cerrar visor"
          onclick={closeViewer}
          class="viewer-close z-20 inline-flex h-9 w-9 items-center justify-center rounded-full
            border border-glass-specular/90 glass-tint text-on-surface shadow-md
            hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-offset-2
            focus-visible:outline-primary {isVideo ? 'absolute -right-3 -top-3' : 'absolute right-5 top-7'}"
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
        {:else if isVideo}
          <!-- svelte-ignore a11y_media_has_caption -->
          <video data-private src={mediaUi.viewer.url} controls autoplay playsinline aria-label={mediaUi.viewer.alt}
            onerror={imageFailed} class="max-h-[75vh] max-w-full rounded-xl bg-scrim"></video>
        {:else}
          <!-- El marco fijo (espacio disponible del visor) recorta la foto ampliada:
               nunca pisa el pie, los botones ni la ×. La foto flota sin placa. -->
          <div class="relative block overflow-hidden" style={frameStyle}>
            <div
              use:viewerZoomInput={viewerZoomArgs}
              data-viewer-stage="true"
              class={stageClass}
              style={stageStyle}
              onclick={onStageClick}
            >
              <img
                bind:this={imageEl}
                data-private
                use:viewerImage={mediaUi.viewer.url}
                src={mediaUi.viewer.url}
                alt={mediaUi.viewer.alt}
                draggable="false"
                onload={imageLoaded}
                onerror={imageFailed}
                data-zoom-scale={zoom.scale}
                data-zoom-x={zoom.x}
                data-zoom-y={zoom.y}
                style={imageStyle}
                class="block shrink-0 object-contain"
              />
            </div>
          </div>
        {/if}
        {#if isVideo}
          {@render caption(false, mediaUi.viewer.alt)}
          {@render controls()}
        {:else}
          <div class="viewer-bar glass-float flex max-w-full flex-wrap items-center justify-center gap-x-gutter-md gap-y-gutter-xs rounded-full px-gutter-md py-1 text-on-surface">
            {@render caption(true, mediaUi.viewer.alt)}
            {@render controls()}
          </div>
        {/if}
      </div>
    </div>
  {/if}
</div>

{#snippet caption(plain: boolean, alt: string)}
  <p data-private class="relative z-10 max-w-md truncate font-body text-body-sm text-on-surface-variant">
    {#if !plain && zoom.zoomed}
      <span
        aria-hidden="true"
        class="absolute inset-0 -z-10 rounded-md glass-tint [--glass-tint-o:85%]"
      ></span>
    {/if}
    {alt}
  </p>
{/snippet}

{#snippet controls()}
  <div class="relative z-10 flex flex-wrap items-center justify-center gap-gutter-sm">
    {#if canZoom}
      <div role="group" aria-label="Zoom de la imagen" class="flex items-center gap-gutter-xs">
        <button
          type="button"
          aria-label="Alejar"
          title="Alejar"
          disabled={!zoom.canZoomOut}
          onclick={() => stepZoom(-1)}
          class={CONTROL}
        >
          <span aria-hidden="true" class="block h-0.5 w-4 rounded-full bg-current"></span>
        </button>
        <button
          type="button"
          aria-label={`Restablecer zoom: ${zoom.percent}%`}
          title="Restablecer zoom"
          onclick={() => zoom.reset(true)}
          class={CONTROL}
        >
          <span class="min-w-12 text-center font-label text-label-md tabular-nums">{zoom.percent}%</span>
        </button>
        <button
          type="button"
          aria-label="Acercar"
          title="Acercar"
          disabled={!zoom.canZoomIn}
          onclick={() => stepZoom(1)}
          class={CONTROL}
        >
          <Icon name="add" class="h-5 w-5" />
        </button>
      </div>
    {/if}
    <ViewerNav />
  </div>
{/snippet}
