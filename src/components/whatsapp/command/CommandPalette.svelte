<script lang="ts">
  import { indicatorDialog } from '../../../scripts/presentation-layer';
  import { onMount } from 'svelte';
  import { getPrimaryModifier, detectPlatform } from '../../../lib/platform';
  import Icon from '../../ui/Icon.svelte';
  import { createCommandPalette } from '../../../scripts/command-palette.svelte';
  import { setPaletteToggleHandler } from '../../../scripts/command-palette-trigger';
  import { createRuntimePaletteDeps, registerRuntimeCommands } from '../../../scripts/command-runtime';
  import { onAccountChange } from '../../../scripts/account-reset';
  import {
    paletteSubtitle,
    paletteTypeLabel,
  } from '../../../scripts/command-search';

  let dialogEl = $state<HTMLDialogElement | null>(null);
  let inputEl = $state<HTMLInputElement | null>(null);

  const palette = createCommandPalette({
    ...createRuntimePaletteDeps(),
    getDialog: () => dialogEl,
    getInput: () => inputEl,
  });

  const open = $derived(palette.open);
  const query = $derived(palette.query);
  const results = $derived(palette.results);
  const activeIndex = $derived(palette.activeIndex);
  const activeOptionId = $derived(activeIndex >= 0 ? optionId(activeIndex) : undefined);
  const emptyText = $derived(
    query.trim() ? `Sin resultados para «${query.trim()}»` : 'No hay chats recientes',
  );
  const modifier = getPrimaryModifier(detectPlatform());

  function optionId(index: number): string {
    return `command-palette-option-${index}`;
  }

  function optionClass(selected: boolean): string {
    const base =
      'flex min-h-11 w-full cursor-pointer items-center gap-gutter-md rounded-xl px-gutter-md ' +
      'py-gutter-sm text-left transition-colors duration-state-change ' +
      'focus-visible:outline-2 focus-visible:outline-primary ';
    return selected
      ? `${base}bg-secondary-container text-on-secondary-container`
      : `${base}text-on-surface hover:bg-surface-container-high/60`;
  }


  // Solo desplaza la opción activa; no lee ni escribe estado reactivo.
  $effect(() => {
    if (!open || activeIndex < 0 || typeof document === 'undefined') return;
    document
      .getElementById(optionId(activeIndex))
      ?.scrollIntoView?.({ block: 'nearest' });
  });

  onMount(() => {
    const unregisterCommands = registerRuntimeCommands();
    const releaseShortcut = setPaletteToggleHandler(() => palette.toggle());
    const onLock = (event: Event): void => {
      if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) {
        palette.handleLock();
      }
    };
    window.addEventListener('shell-lock-changed', onLock);
    const stopAccount = onAccountChange((change) => {
      if (change.type === 'reset') palette.handleAccountReset();
    });
    let observer: MutationObserver | undefined;
    const storageGate = document.getElementById('storage-gate');
    if (storageGate && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        if (!storageGate.hidden) palette.closePalette(false);
      });
      observer.observe(storageGate, { attributes: true, attributeFilter: ['hidden'] });
    }
    return () => {
      releaseShortcut();
      unregisterCommands();
      window.removeEventListener('shell-lock-changed', onLock);
      stopAccount();
      observer?.disconnect();
      palette.dispose();
    };
  });
</script>

<dialog
  {@attach indicatorDialog}
  id="command-palette"
  bind:this={dialogEl}
  aria-labelledby="command-palette-title"
  aria-modal="true"
  class="command-palette"
  oncancel={(event) => {
    event.preventDefault();
    palette.closePalette(true);
  }}
  onclose={() => {
    if (palette.open) palette.closePalette(false);
  }}
  onclick={(event) => {
    if (event.target === dialogEl) palette.closePalette(true);
  }}
>
  <div
    class="glass-menu motion-popup flex max-h-[min(70vh,32rem)] w-[min(36rem,calc(100vw-2rem))] flex-col overflow-hidden rounded-2xl text-on-surface"
  >
    <h2 id="command-palette-title" class="sr-only">Paleta de comandos</h2>
    <p id="command-palette-help" class="sr-only">
      Escribe para buscar chats, secciones, ajustes y acciones. Usa las flechas para moverte,
      Inicio y Fin para ir al principio o al final, Intro para abrir y Escape para cerrar.
    </p>
    <div class="flex items-center gap-gutter-sm border-b border-outline-variant/40 px-gutter-md py-gutter-sm">
      <label for="command-palette-input" class="sr-only">Buscar chat, sección o acción</label>
      <span class="inline-flex h-5 w-5 shrink-0 items-center justify-center text-on-surface-variant">
        <Icon name="search" class="h-5 w-5" />
      </span>
      <input
        bind:this={inputEl}
        id="command-palette-input"
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls="command-palette-listbox"
        aria-autocomplete="list"
        aria-activedescendant={activeOptionId}
        aria-describedby="command-palette-help"
        aria-label="Buscar chat, sección o acción"
        placeholder="Ir a un chat, sección o acción…"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        class="min-w-0 flex-1 border-none bg-transparent p-0 font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus-visible:outline-none"
        value={query}
        oninput={(event) => palette.setQuery(event.currentTarget.value)}
        onkeydown={(event) => {
          palette.handleKeydown(event);
        }}
      />
      <span class="flex shrink-0 items-center gap-1 text-label-sm text-on-surface-variant" aria-hidden="true">
        <kbd class="rounded border border-outline-variant px-1 py-0.5">{modifier}</kbd>
        <span>+</span>
        <kbd class="rounded border border-outline-variant px-1 py-0.5">K</kbd>
      </span>
    </div>

    <div
      id="command-palette-listbox"
      role="listbox"
      aria-label="Resultados"
      hidden={results.length === 0}
      class="scrollbar-overlay flex max-h-[min(56vh,24rem)] flex-col gap-0.5 overflow-y-auto p-gutter-xs"
    >
      {#each results as result, index (result.id)}
        <button
          type="button"
          role="option"
          tabindex="-1"
          id={optionId(index)}
          aria-selected={index === activeIndex}
          class={optionClass(index === activeIndex)}
          onmousedown={(event) => event.preventDefault()}
          onclick={() => palette.activateById(result.id)}
          onpointermove={() => {
            if (index !== activeIndex) palette.setActiveId(result.id);
          }}
        >
          <Icon name={result.icon ?? 'search'} class="h-5 w-5 shrink-0" />
          <span class="min-w-0 flex-1">
            <span
              class="block truncate font-label text-label-lg"
              data-private={result.kind === 'chat' ? '' : undefined}>{result.title}</span>
            {#if paletteSubtitle(result)}
              <span
                class="block truncate font-body text-body-sm {index === activeIndex ? 'opacity-80' : 'text-on-surface-variant'}"
                >{paletteSubtitle(result)}</span
              >
            {/if}
          </span>
          <span class="shrink-0 font-label text-label-sm opacity-70"
            >{paletteTypeLabel(result)}</span
          >
        </button>
      {/each}
    </div>
    {#if results.length === 0}
      <p
        role="status"
        class="px-gutter-lg py-gutter-xl text-center font-body text-body-md text-on-surface-variant"
      >
        {emptyText}
      </p>
    {/if}

    <footer
      class="flex flex-wrap items-center gap-x-gutter-md gap-y-1 border-t border-outline-variant/40 px-gutter-lg py-gutter-sm font-label text-label-sm text-on-surface-variant"
    >
      <span><kbd>↑</kbd> <kbd>↓</kbd> mover</span>
      <span><kbd>Inicio</kbd> <kbd>Fin</kbd> extremos</span>
      <span><kbd>Intro</kbd> abrir</span>
      <span><kbd>Esc</kbd> cerrar</span>
    </footer>
  </div>
</dialog>

<style>
  #command-palette {
    position: fixed;
    inset: 0;
    width: 100%;
    height: 100%;
    max-width: none;
    max-height: none;
    margin: 0;
    padding: min(14vh, 7rem) 1rem 1rem;
    border: 0;
    background: transparent;
    color: inherit;
    overflow: hidden;
  }
  #command-palette[open] {
    display: flex;
    align-items: flex-start;
    justify-content: center;
  }
  #command-palette::backdrop {
    background: rgb(0 0 0 / 45%);
  }
  #command-palette kbd {
    font: inherit;
  }
</style>
