<script lang="ts">
  import { parseRichText, type RichTextNode } from '../../../scripts/rich-text';
  import { openRichLink } from '../../../scripts/conversation-links';

  interface Props {
    text: string;
  }
  let { text }: Props = $props();
  const nodes = $derived(parseRichText(text));

  function marks(node: RichTextNode): string {
    return [
      node.bold ? 'font-bold' : '',
      node.italic ? 'italic' : '',
      node.strike ? 'line-through' : '',
      node.mono ? 'tabular-nums' : '',
    ]
      .filter(Boolean)
      .join(' ');
  }

  function open(event: MouseEvent, href: string | undefined): void {
    event.preventDefault();
    if (href) void openRichLink(href);
  }
</script>

<p class="whitespace-pre-wrap break-words text-pretty">
  {#each nodes as node}
    {#if node.type === 'link' && node.href}
      <a
        href={node.href}
        class="cursor-pointer text-primary underline underline-offset-2 {marks(node)}"
        onclick={(event) => open(event, node.href)}
      >{node.text}</a>
    {:else}
      <span class={marks(node)}>{node.text}</span>
    {/if}
  {/each}
</p>
