<script lang="ts">
  import type { CommonGroup } from '../../../types/people';
  import Icon from '../../ui/Icon.svelte';
  import { openChatByJid, PRESSABLE, ROW } from './panel-actions';

  let { groups }: { groups: CommonGroup[] } = $props();
</script>

<section aria-label="Grupos en común" class="glass-card rounded-3xl p-gutter-sm">
  <h3 class="px-gutter-sm font-title text-title-md text-on-surface">Grupos en común ({groups.length})</h3>
  <p class="px-gutter-sm font-body text-body-sm text-on-surface-variant">Según el historial de este equipo.</p>
  {#if groups.length}
    <ul class="flex flex-col">
      {#each groups as group (group.jid)}
        <li>
          <button type="button" class={ROW + PRESSABLE} onclick={() => openChatByJid(group.jid, group.name)}>
            <Icon name="groups" class="h-5 w-5 shrink-0 text-primary" />
            <span dir="auto" data-private class="min-w-0 flex-1 truncate">{group.name}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>
