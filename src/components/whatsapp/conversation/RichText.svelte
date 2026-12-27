<script lang="ts">
  import { parseRichText, type RichTextNode } from '../../../scripts/rich-text';
  import { openRichLink } from '../../../scripts/conversation-links';
  import { openPerson } from '../../../scripts/chat-info-panel.svelte';
  import { mentionPerson } from '../../../scripts/mentions.svelte';
  import { splitMentions } from '../../../scripts/mentions-logic';
  import type { MentionPerson } from '../../../types/people';

  interface Props {
    text: string;
  }
  let { text }: Props = $props();
  // Las menciones solo cambian cómo se ve: el texto guardado sigue igual.
  const nodes = $derived(parseRichText(text).flatMap((node): (RichTextNode & { person?: MentionPerson })[] => (
    node.type === 'text'
      ? splitMentions(node.text, mentionPerson).map((part) => ({ ...node, text: part.text, person: part.person }))
      : [node]
  )));

  function openMention(person: MentionPerson): void {
    if (!window.getSelection()?.toString()) openPerson(person.jid, person.name);
  }

  function onMentionKey(event: KeyboardEvent, person: MentionPerson): void {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    openPerson(person.jid, person.name);
  }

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

<p data-private class="whitespace-pre-wrap break-words text-pretty">
  {#each nodes as node}
    {#if node.type === 'link' && node.href}
      <a
        href={node.href}
        class="cursor-pointer text-primary underline underline-offset-2 {marks(node)}"
        onclick={(event) => open(event, node.href)}
      >{node.text}</a>
    {:else if node.person}
      {@const person = node.person}
      <!-- span y no button: se parte en dos líneas y se puede seleccionar con el texto. -->
      <span role="button" tabindex="0" aria-label={`Ver ficha de ${person.name}`}
        class="cursor-pointer font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-primary {marks(node)}"
        onclick={() => openMention(person)} onkeydown={(event) => onMentionKey(event, person)}>{node.text}</span>
    {:else}
      <span class={marks(node)}>{node.text}</span>
    {/if}
  {/each}
</p>
