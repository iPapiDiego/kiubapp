<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { isTauriRuntime } from '../../../lib/platform';
  import { requestMessageJump } from '../../../scripts/conversation-bus';
  import { loadThumbnail } from '../../../scripts/conversation-media';
  import { quotedPreviewContent } from '../../../scripts/quoted-logic';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    senderName: string;
    preview: string;
    /** Mensaje citado completo para mostrar tipo y miniatura en el editor. */
    message?: Message | null;
    /** Id del original: convierte la cita en un botón que salta al mensaje. */
    quotedId?: string | null;
  }
  let { senderName, preview, message = null, quotedId = null }: Props = $props();

  const native = isTauriRuntime();
  const content = $derived(quotedPreviewContent(message, preview));
  let thumb = $state<string | null>(null);

  $effect(() => {
    const current = message;
    thumb = null;
    if (!current || !content.thumbnail) return;
    let alive = true;
    void loadThumbnail(native, current).then((source) => {
      if (alive && source) thumb = source;
    });
    return () => { alive = false; };
  });

  const FRAME = 'flex w-full items-stretch gap-gutter-sm rounded-md border '
    + 'border-glass-specular/70 glass-tint [--glass-tint-o:55%] px-gutter-sm py-gutter-xs';
  const BUTTON = `${FRAME} cursor-pointer text-left transition-colors duration-state-change `
    + 'hover:border-primary/50 hover:bg-surface-container-high/40 focus-visible:outline-2 '
    + 'focus-visible:outline-offset-2 focus-visible:outline-primary';
</script>

{#snippet body()}
  <span class="w-1 shrink-0 self-stretch rounded-full bg-primary"></span>
  {#if thumb}
    <img
      src={thumb}
      alt=""
      class="h-10 w-10 shrink-0 rounded-md border border-glass-specular/60 object-cover"
    />
  {/if}
  <span class="flex min-w-0 flex-1 flex-col">
    <span class="truncate font-label text-label-sm text-primary">{senderName}</span>
    {#if content.type}
      <span class="flex min-w-0 items-center gap-1 font-label text-label-sm text-on-surface-variant">
        <Icon name={content.type.icon} class="h-3.5 w-3.5" />
        <span class="shrink-0">{content.type.label}</span>
        {#if content.text}
          <span class="min-w-0 truncate font-body text-body-sm text-on-surface">· {content.text}</span>
        {/if}
      </span>
    {:else}
      <span class="truncate font-body text-body-sm text-on-surface-variant">{content.text}</span>
    {/if}
  </span>
{/snippet}

{#if quotedId}
  <button
    type="button"
    aria-label="Ir al mensaje citado"
    title="Ir al mensaje citado"
    onclick={() => requestMessageJump(quotedId)}
    class={BUTTON}
  >
    {@render body()}
  </button>
{:else}
  <div class={FRAME}>
    {@render body()}
  </div>
{/if}
