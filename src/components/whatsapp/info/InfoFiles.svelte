<script lang="ts">
  import { isTauriRuntime } from '../../../lib/platform';
  import { waGalleryList, waMessagesSearch } from '../../../lib/tauri/wa';
  import Icon from '../../ui/Icon.svelte';
  import { jumpFromPanel, PRESSABLE, ROW } from './panel-actions';

  let { jid }: { jid: string } = $props();
  type Kind = 'documents' | 'links';
  interface Item { id: string; label: string }
  let open = $state<Kind | null>(null);
  let items = $state<Item[]>([]);
  let status = $state<'loading' | 'ready' | 'failed'>('ready');
  let request = 0;

  // Nada se pide hasta abrir la sección.
  async function load(kind: Kind): Promise<Item[]> {
    if (kind === 'links') {
      const page = await waMessagesSearch({ chat_jid: jid, text: 'http', limit: 30, before: null });
      return page.results.map((result) => ({ id: result.id, label: result.snippet }));
    }
    if (!isTauriRuntime()) return [];
    const page = await waGalleryList({ kinds: ['document'], chat_jid: jid, before: null, limit: 30 });
    return page.items.map(({ message }) => ({
      id: message.id, label: message.media?.file_name || message.caption || 'Documento',
    }));
  }

  async function toggle(kind: Kind): Promise<void> {
    open = open === kind ? null : kind;
    const current = ++request;
    items = [];
    if (!open) return;
    status = 'loading';
    try {
      const found = await load(kind);
      if (current !== request) return;
      items = found;
      status = 'ready';
    } catch {
      if (current === request) status = 'failed';
    }
  }
</script>

<section aria-label="Documentos y enlaces" class="glass-card rounded-3xl p-gutter-sm">
  {#each [['documents', 'Documentos', 'description'], ['links', 'Enlaces', 'link']] as const as [kind, label, icon] (kind)}
    <button type="button" class={ROW + PRESSABLE} aria-expanded={open === kind} onclick={() => void toggle(kind)}>
      <Icon name={icon} class="h-5 w-5 shrink-0 text-primary" />
      <span class="min-w-0 flex-1">{label}</span>
      <Icon name="chevron_right" class="h-4 w-4 text-on-surface-variant {open === kind ? 'rotate-90' : ''}" />
    </button>
    {#if open === kind}
      {#if status === 'loading'}
        <p role="status" class="px-gutter-sm font-body text-body-sm text-on-surface-variant">Cargando…</p>
      {:else if status === 'failed'}
        <p role="alert" class="px-gutter-sm font-body text-body-sm text-error">No se pudieron cargar.</p>
      {:else if items.length === 0}
        <p class="px-gutter-sm font-body text-body-sm text-on-surface-variant">No hay nada todavía.</p>
      {:else}
        <ul class="flex flex-col">
          {#each items as item (item.id)}
            <li>
              <button type="button" class={ROW + PRESSABLE} onclick={() => jumpFromPanel(item.id, jid)}>
                <span data-private class="truncate font-body text-body-sm">{item.label}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  {/each}
</section>
