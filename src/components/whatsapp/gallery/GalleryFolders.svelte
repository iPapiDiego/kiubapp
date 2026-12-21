<script lang="ts">
  import searchIcon from '../../../assets/icons/search.svg?raw';
  import type { GalleryFolder, MediaFilter } from '../../../scripts/media-logic';
  import { initialsFor } from '../../../scripts/chats-logic';

  interface Props {
    folders: GalleryFolder[];
    totalCount: number;
    activeJid: string | null;
    filter: MediaFilter;
    inputQuery: string;
    selectionMode: boolean;
    selectedCount: number;
    onselectfolder: (jid: string | null) => void;
    onfilter: (filter: MediaFilter) => void;
    onquery: (value: string) => void;
    ontoggleselection: () => void;
  }

  let {
    folders,
    totalCount,
    activeJid,
    filter,
    inputQuery,
    selectionMode,
    selectedCount,
    onselectfolder,
    onfilter,
    onquery,
    ontoggleselection,
  }: Props = $props();

  const FILTERS: { id: MediaFilter; label: string }[] = [
    { id: 'all', label: 'Todo' },
    { id: 'image', label: 'Fotos' },
    { id: 'video', label: 'Vídeos' },
    { id: 'document', label: 'Docs' },
    { id: 'link', label: 'Enlaces' },
  ];
  const ICON = {
    collections:
      'M2 6H0v5h.01L0 20c0 1.1.9 2 2 2h18v-2H2V6zm20-2h-8l-2-2H6c-1.1 0-1.99.9-1.99 2L4 16c0 '
      + '1.1.9 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2z',
    select: 'M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 '
      + '16H5V5h14v14zM17.99 9l-1.41-1.42-6.59 6.59-2.58-2.57-1.42 1.41 4 3.99z',
    more: 'M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 '
      + '2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
  };
  const ICON_BUTTON = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'border border-glass-specular/90 bg-surface-container-lowest/60 text-on-surface '
    + 'shadow-sm backdrop-blur-xl transition-all duration-state-change '
    + 'hover:bg-surface-container-lowest/90 active:scale-95 disabled:opacity-50';

  function chipClass(active: boolean): string {
    if (active) {
      return 'inline-flex shrink-0 items-center justify-center rounded-full border '
        + 'border-glass-specular/80 bg-secondary-container/90 px-gutter-sm py-gutter-xs '
        + 'font-label text-label-md '
        + 'text-on-secondary-container shadow-sm backdrop-blur-md';
    }
    return 'inline-flex shrink-0 items-center justify-center rounded-full border '
      + 'border-glass-specular/75 bg-surface-container-lowest/50 px-gutter-sm py-gutter-xs '
      + 'font-label text-label-md '
      + 'text-on-surface shadow-sm backdrop-blur-md transition-colors duration-state-change '
      + 'hover:bg-surface-container-lowest/85';
  }

  function folderClass(active: boolean): string {
    const base = 'flex w-full shrink-0 items-center gap-gutter-md rounded-lg p-gutter-md text-left '
      + 'transition-all duration-state-change';
    if (active) {
      return `${base} border border-glass-specular bg-surface-container-lowest/70 shadow-md `
        + 'ring-1 ring-glass-specular/50 backdrop-blur-xl';
    }
    return `${base} border border-transparent `
      + 'hover:border-glass-specular/70 hover:bg-surface-container-lowest/50';
  }
</script>

<aside
  aria-label="Carpetas multimedia"
  class="flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r border-glass-specular/60
    bg-surface-container-lowest/30 p-gutter-lg backdrop-blur-xl"
>
  <header class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <div class="flex min-w-0 items-center gap-gutter-sm">
      <h1 class="font-headline text-headline-lg text-on-surface">Multimedia</h1>
      <span
        class="shrink-0 rounded-full border border-glass-specular/80
          bg-surface-container-lowest/60 px-gutter-sm py-0.5 font-label text-label-sm
          tabular-nums text-primary shadow-sm"
        >{totalCount}</span
      >
    </div>
    <div class="flex shrink-0 items-center gap-gutter-xs">
      <button
        type="button"
        aria-label="Seleccionar varios"
        aria-pressed={selectionMode}
        title={selectionMode ? 'Salir de la selección' : 'Seleccionar varios'}
        onclick={ontoggleselection}
        class="{ICON_BUTTON} {selectionMode ? 'bg-primary text-on-primary' : ''}"
      >
        <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.select} />
        </svg>
      </button>
      <button type="button" aria-label="Opciones de galería" disabled class={ICON_BUTTON}>
        <svg class="h-[18px] w-[18px]" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d={ICON.more} />
        </svg>
      </button>
    </div>
  </header>

  <form
    role="search"
    onsubmit={(event) => event.preventDefault()}
    class="flex w-full items-center gap-gutter-sm rounded-full border border-glass-specular/90
      bg-surface-container-lowest/55 px-gutter-lg py-gutter-sm shadow-sm backdrop-blur-xl
      transition-colors duration-state-change focus-within:border-primary/45
      focus-within:bg-surface-container-lowest/85"
  >
    <span
      class="inline-flex h-5 w-5 shrink-0 items-center justify-center text-on-surface-variant
        [&>svg]:h-full [&>svg]:w-full"
      aria-hidden="true">{@html searchIcon}</span
    >
    <input
      type="search"
      aria-label="Buscar fotos, enlaces o documentos"
      placeholder="Buscar fotos, enlaces o docs"
      value={inputQuery}
      oninput={(event) => onquery(event.currentTarget.value)}
      class="w-full border-none bg-transparent p-0 font-body text-body-md text-on-surface
        placeholder:text-on-surface-variant focus-visible:outline-none"
    />
  </form>

  <div
    class="scrollbar-overlay flex flex-nowrap items-center gap-gutter-xs overflow-x-auto pb-0.5"
    role="group"
    aria-label="Tipo de archivo"
  >
    {#each FILTERS as item (item.id)}
      <button
        type="button"
        aria-pressed={filter === item.id}
        onclick={() => onfilter(item.id)}
        class={chipClass(filter === item.id)}>{item.label}</button
      >
    {/each}
  </div>

  {#if selectionMode}
    <p
      role="status"
      aria-live="polite"
      class="rounded-full border border-glass-specular/80 bg-surface-container-lowest/60
        px-gutter-md py-gutter-xs text-center text-body-sm text-primary shadow-sm"
    >
      {selectedCount === 0
        ? 'Toca miniaturas para seleccionarlas'
        : `${selectedCount} ${selectedCount === 1 ? 'seleccionado' : 'seleccionados'}`}
    </p>
  {/if}

  <div class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-xs overflow-y-auto pr-0.5">
    {#each folders as folder (folder.chatJid ?? 'all')}
      {@const active = activeJid === folder.chatJid}
      <button
        type="button"
        aria-pressed={active}
        onclick={() => onselectfolder(folder.chatJid)}
        class={folderClass(active)}
      >
        {#if folder.kind === 'all'}
          <span
            class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2
              border-glass-specular bg-primary text-on-primary shadow-sm"
            aria-hidden="true"
          >
            <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
              <path d={ICON.collections} />
            </svg>
          </span>
        {:else}
          <span
            class="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border-2
              border-glass-specular/90 font-title text-title-md shadow-sm
              {folder.kind === 'group'
                ? 'bg-primary-container text-on-primary-container'
                : 'bg-secondary-container text-on-secondary-container'}"
            aria-hidden="true">{initialsFor(folder.name)}</span
          >
        {/if}
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="truncate font-title text-title-md text-on-surface">{folder.name}</span>
          <span
            class="truncate text-body-sm {active ? 'text-primary' : 'text-on-surface-variant'}"
            >{folder.summary}</span
          >
        </span>
      </button>
    {/each}
  </div>
</aside>
