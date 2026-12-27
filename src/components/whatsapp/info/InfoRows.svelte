<script lang="ts">
  import { isTauriRuntime } from '../../../lib/platform';
  import { waStarredList } from '../../../lib/tauri/wa';
  import { requestMessageJump } from '../../../scripts/conversation-bus';
  import { loadStarredPage } from '../../../scripts/media-data';
  import type { ChatKind, Message } from '../../../types/wa';
  import Icon from '../../ui/Icon.svelte';
  import { isEncrypted, starredPreview } from './chat-info-logic';

  let { jid, kind, starred }: { jid: string; kind: ChatKind; starred: number | null } = $props();
  let openRow = $state<'starred' | 'crypto' | null>(null);
  let messages = $state<Message[]>([]);
  let failed = $state(false);
  const ROW = 'flex min-h-11 w-full items-center gap-gutter-md rounded-2xl px-gutter-sm text-left '
    + 'font-body text-body-md text-on-surface';
  const PRESSABLE = ' hover:bg-surface-container-high/50 focus-visible:outline-2 focus-visible:outline-primary';

  function toggleStarred(): void {
    openRow = openRow === 'starred' ? null : 'starred';
  }

  $effect(() => {
    void starred;
    if (openRow === 'starred') void loadStarred();
  });

  async function loadStarred(): Promise<void> {
    failed = false;
    try {
      const page = isTauriRuntime()
        ? await waStarredList({ chat_jid: jid, before: null, limit: 50 })
        : await loadStarredPage(null);
      const list = page.items.map((item) => item.message);
      messages = isTauriRuntime() ? list : list.slice(0, starred ?? 0);
    } catch {
      failed = true;
    }
  }
</script>

<section aria-label="Más información" class="glass-card rounded-3xl p-gutter-sm">
  {#if starred !== null && starred > 0}
    <button type="button" class={ROW + PRESSABLE} aria-expanded={openRow === 'starred'} onclick={toggleStarred}>
      <Icon name="star" class="h-5 w-5 shrink-0 text-primary" />
      <span class="min-w-0 flex-1">Mensajes destacados</span>
      <span class="text-on-surface-variant">{starred}</span>
    </button>
    {#if openRow === 'starred'}
      {#if failed}
        <p role="alert" class="px-gutter-sm py-1 font-body text-body-sm text-error">No se pudieron cargar.</p>
      {:else}
        <ul class="flex flex-col">
          {#each messages as message (message.id)}
            <li>
              <button type="button" class={ROW + PRESSABLE} onclick={() => requestMessageJump(message.id, jid)}>
                <span data-private class="truncate font-body text-body-sm">{starredPreview(message)}</span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    {/if}
  {:else if starred === 0}
    <p class={ROW}>
      <Icon name="star" class="h-5 w-5 shrink-0 text-primary" />
      <span class="min-w-0 flex-1">Mensajes destacados</span>
      <span class="text-on-surface-variant">0</span>
    </p>
  {/if}
  {#if isEncrypted(kind)}
    <button type="button" class={ROW + PRESSABLE} aria-expanded={openRow === 'crypto'}
      onclick={() => (openRow = openRow === 'crypto' ? null : 'crypto')}>
      <Icon name="lock" class="h-5 w-5 shrink-0 text-primary" />
      <span class="min-w-0 flex-1">Cifrado de extremo a extremo</span>
      <Icon name="chevron_right" class="h-4 w-4 text-on-surface-variant {openRow === 'crypto' ? 'rotate-90' : ''}" />
    </button>
    {#if openRow === 'crypto'}
      <p class="px-gutter-sm pb-gutter-xs font-body text-body-sm text-on-surface-variant">
        Los mensajes y las llamadas de este chat solo pueden leerlos o escucharlos quienes participan en él.
      </p>
    {/if}
  {/if}
</section>
