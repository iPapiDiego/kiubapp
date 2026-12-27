<script lang="ts">
  import { onDestroy } from 'svelte';
  import {
    dividerKey, SPLIT_DIVIDER, splitRatioBounds, splitLayout,
  } from '../../../scripts/split-layout';
  import { panelUi } from '../../../scripts/conversation-panels.svelte';
  import ConversationPane from './ConversationPane.svelte';
  import MediaViewer from './MediaViewer.svelte';

  let host = $state<HTMLDivElement | null>(null);
  let measured = $state(0);
  let ratio = $state(0.5);
  let dragging = $state(false);
  let stopDrag: (() => void) | null = null;

  const width = $derived(
    measured > 0 ? measured : (typeof window === 'undefined' ? 1200 : window.innerWidth),
  );
  const leftOpen = $derived(panelUi.left !== null);
  const rightOpen = $derived(panelUi.right !== null);
  const bothOpen = $derived(leftOpen && rightOpen);
  const anyOpen = $derived(leftOpen || rightOpen);
  // Con un solo chat no hay dos paneles: ocupa todo el ancho y sin ancho fijo.
  const layout = $derived(splitLayout({ width, ratio, active: panelUi.active }));
  const splitActive = $derived(bothOpen && layout.split);
  const leftHidden = $derived(
    rightOpen && (!leftOpen || (bothOpen && !layout.split && panelUi.active !== 'left')),
  );
  const rightHidden = $derived(bothOpen && !layout.split && panelUi.active !== 'right');

  function onDividerKey(event: KeyboardEvent): void {
    if (!splitActive || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    ratio = dividerKey(event.key, { width, ratio });
  }

  function onDividerPointer(event: PointerEvent): void {
    if (!splitActive || event.button !== 0) return;
    const root = host;
    if (!root) return;
    event.preventDefault();
    const rect = root.getBoundingClientRect();
    stopDrag?.();
    dragging = true;
    const move = (next: PointerEvent): void => {
      if (!rect.width) return;
      const { min, max } = splitRatioBounds(rect.width);
      const raw = (next.clientX - rect.left) / rect.width;
      ratio = Math.min(max, Math.max(min, raw));
    };
    const up = (): void => stopDrag?.();
    stopDrag = () => {
      stopDrag = null;
      dragging = false;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  onDestroy(() => stopDrag?.());
</script>

<div
  bind:this={host}
  bind:clientWidth={measured}
  class="split-view relative flex h-full min-h-0 min-w-0 w-full {anyOpen ? '' : 'pointer-events-none'}"
  data-split={splitActive ? 'true' : 'false'}
  data-dragging={dragging ? 'true' : undefined}
>
  <div
    data-panel-slot="left"
    class="relative h-full min-h-0 min-w-0 overflow-hidden {bothOpen ? 'shrink-0' : 'flex-1'}"
    style={bothOpen ? `width: ${layout.left}px` : undefined}
    hidden={leftHidden}
  >
    <ConversationPane side={'left'} />
  </div>

  {#if splitActive}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div
      role="separator"
      tabindex="0"
      aria-orientation="vertical"
      aria-label="Ajustar el ancho de los paneles"
      aria-valuenow={Math.round(ratio * 100)}
      aria-valuemin="0"
      aria-valuemax="100"
      onkeydown={onDividerKey}
      onpointerdown={onDividerPointer}
      class="split-divider shrink-0 touch-none cursor-col-resize focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
      style={`width: ${SPLIT_DIVIDER}px`}
    >
      <span aria-hidden="true" class="split-divider-grip"></span>
    </div>
  {/if}

  {#if rightOpen}
    <div
      data-panel-slot="right"
      class="relative h-full min-h-0 min-w-0 overflow-hidden {bothOpen ? 'shrink-0' : 'flex-1'}"
      style={bothOpen ? `width: ${layout.right}px` : undefined}
      hidden={rightHidden}
    >
      <ConversationPane side={'right'} />
    </div>
  {/if}

  {#if anyOpen}
    <MediaViewer />
  {/if}
</div>

<style>
  .split-divider {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: center;
    background: transparent;
  }

  .split-divider::before {
    content: '';
    position: absolute;
    inset: 0 auto 0 50%;
    width: 1px;
    transform: translateX(-50%);
    background: var(--color-outline-variant);
  }

  .split-divider:hover::before,
  .split-divider:focus-visible::before,
  :global(.split-view[data-dragging='true']) .split-divider::before {
    width: 2px;
    background: var(--color-primary);
  }

  .split-divider-grip {
    position: relative;
    height: 36px;
    width: 4px;
    border-radius: 9999px;
    background: var(--color-outline);
    opacity: 0.7;
  }

  @media (prefers-reduced-motion: reduce) {
    .split-divider,
    .split-divider::before {
      transition: none;
    }
  }
</style>
