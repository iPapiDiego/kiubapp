<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import { waMessagesBySender } from '../../../lib/tauri/people';
  import { formatChatTime } from '../../../scripts/chats-logic';
  import type { MessageSearchResult } from '../../../types/wa';
  import { jumpFromPanel, PRESSABLE, ROW } from './panel-actions';

  let { chatJid, sender }: { chatJid: string; sender: string } = $props();
  let results = $state<MessageSearchResult[]>([]);
  let cursor = $state<string | null>(null);
  let status = $state<'loading' | 'ready' | 'failed'>('loading');
  let alive = true;
  const now = Math.floor(Date.now() / 1000);

  async function page(before: string | null) {
    if (isTauriRuntime()) return waMessagesBySender({ chat_jid: chatJid, sender, limit: 30, before });
    const { demoGroupMessages } = await import('../../../scripts/demo-group');
    const found = demoGroupMessages().filter((message) => message.sender_jid === sender).reverse();
    return {
      results: found.map((m) => ({ ...m, snippet: m.text ?? m.caption ?? 'Archivo' })),
      next_cursor: null,
    };
  }

  async function load(): Promise<void> {
    status = 'loading';
    try {
      const next = await page(cursor);
      if (!alive) return;
      results = [...results, ...next.results];
      cursor = next.next_cursor;
      status = 'ready';
    } catch {
      if (alive) status = 'failed';
    }
  }

  onMount(() => {
    void load();
    return () => { alive = false; };
  });
</script>

<section aria-label="Sus mensajes en este grupo" class="glass-card rounded-3xl p-gutter-sm">
  <h3 class="px-gutter-sm font-title text-title-md text-on-surface">Sus mensajes en este grupo</h3>
  <ul class="flex flex-col">
    {#each results as result (result.id)}
      <li>
        <button type="button" class={ROW + PRESSABLE} onclick={() => jumpFromPanel(result.id, chatJid)}>
          <span dir="auto" data-private class="min-w-0 flex-1 truncate font-body text-body-sm">{result.snippet}</span>
          <span data-private class="shrink-0 font-body text-body-sm text-on-surface-variant">{formatChatTime(result.timestamp, now)}</span>
        </button>
      </li>
    {/each}
  </ul>
  {#if status === 'loading'}
    <p role="status" class="px-gutter-sm font-body text-body-sm text-on-surface-variant">Cargando…</p>
  {:else if status === 'failed'}
    <p role="alert" class="px-gutter-sm font-body text-body-sm text-error">No se pudieron cargar.</p>
    <button type="button" class={ROW + PRESSABLE} onclick={() => void load()}>Reintentar</button>
  {:else if results.length === 0}
    <p class="px-gutter-sm font-body text-body-sm text-on-surface-variant">No hay mensajes guardados suyos.</p>
  {:else if cursor}
    <button type="button" class={ROW + PRESSABLE} onclick={() => void load()}>Cargar más</button>
  {/if}
</section>
