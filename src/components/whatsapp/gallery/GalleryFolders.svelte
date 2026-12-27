<script lang="ts">
  import { smoothWheel } from '../../../scripts/smooth-wheel';
  import type { GalleryFolder, MediaFilter } from '../../../scripts/media-logic';
  import Icon from '../../ui/Icon.svelte';
  import FolderAvatar from './FolderAvatar.svelte';
  import { staggerOnShow } from '../../ui/motion';

  interface Props {
    folders: GalleryFolder[];
    totalCount: number;
    partial?: boolean;
    loading?: boolean;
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
    partial = false,
    loading = false,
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
  const ICON_BUTTON = 'glass-button inline-flex h-9 w-9 shrink-0 items-center justify-center '
    + 'rounded-full text-on-surface transition-all duration-state-change active:scale-95 '
    + 'disabled:opacity-50';
  const ICON_BUTTON_ACTIVE = 'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full '
    + 'border border-glass-specular bg-primary text-on-primary shadow-sm transition-all '
    + 'duration-state-change active:scale-95';

  function chipClass(active: boolean): string {
    const base = 'glass-chip inline-flex shrink-0 items-center justify-center rounded-full '
      + 'px-gutter-sm py-gutter-xs font-label text-label-md '
      + 'transition-colors duration-state-change';
    return active ? base : `${base} text-on-surface hover:bg-surface-container-lowest/85`;
  }

  function folderClass(active: boolean): string {
    const base = 'flex w-full shrink-0 items-center gap-gutter-md rounded-lg p-gutter-md text-left '
      + 'transition-all duration-state-change border ';
    if (active) return `${base} glass-row-active ring-1 ring-glass-specular/50`;
    return `${base} border-transparent `
      + 'hover:border-glass-specular/70 hover:bg-surface-container-lowest/50';
  }
</script>

<aside
  aria-label="Carpetas multimedia"
  class="glass-panel flex h-full min-h-0 min-w-0 flex-col gap-gutter-md border-r p-gutter-lg"
>
  <header data-window-title class="flex items-center justify-between gap-gutter-sm px-gutter-xs">
    <div class="flex min-w-0 items-center gap-gutter-sm">
      <h1 class="font-headline text-headline-lg text-on-surface">Multimedia</h1>
      <span
        data-private
        class="shrink-0 rounded-full border border-glass-specular/80
          glass-tint [--glass-tint-o:60%] px-gutter-sm py-0.5 font-label text-label-sm
          tabular-nums text-primary shadow-sm"
        >{loading && totalCount === 0 ? '…' : `${totalCount}${partial ? '+' : ''}`}</span
      >
    </div>
    <div class="flex shrink-0 items-center gap-gutter-xs">
      <button
        type="button"
        aria-label="Seleccionar varios"
        aria-pressed={selectionMode}
        title={selectionMode ? 'Salir de la selección' : 'Seleccionar varios'}
        onclick={ontoggleselection}
        class={selectionMode ? ICON_BUTTON_ACTIVE : ICON_BUTTON}
      >
        <Icon name="check_box" class="h-[18px] w-[18px]" />
      </button>
      <button type="button" aria-label="Opciones de galería" disabled class={ICON_BUTTON}>
        <Icon name="more_horiz" class="h-[18px] w-[18px]" />
      </button>
    </div>
  </header>

  <form
    role="search"
    onsubmit={(event) => event.preventDefault()}
    class="glass-field flex w-full items-center gap-gutter-sm rounded-full px-gutter-lg
      py-gutter-sm transition-colors duration-state-change"
  >
    <Icon name="search" class="h-[18px] w-[18px] text-on-surface-variant" />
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
      class="glass-field rounded-full px-gutter-md py-gutter-xs text-center text-body-sm
        text-primary"
    >
      {selectedCount === 0
        ? 'Toca miniaturas para seleccionarlas'
        : `${selectedCount} ${selectedCount === 1 ? 'seleccionado' : 'seleccionados'}`}
    </p>
  {/if}

  <div use:smoothWheel
    use:staggerOnShow={':scope > button'}
    class="scrollbar-overlay flex min-h-0 flex-1 flex-col gap-gutter-xs overflow-y-auto pr-0.5"
  >
    {#each folders as folder (folder.chatJid ?? 'all')}
      {@const active = activeJid === folder.chatJid}
      <button
        type="button"
        data-private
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
            <Icon name="photo_library" class="h-[22px] w-[22px]" />
          </span>
        {:else if folder.chatJid}
          <FolderAvatar
            jid={folder.chatJid}
            name={folder.name}
            group={folder.kind === 'group'}
          />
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
