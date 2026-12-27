<script lang="ts">
  import { isLinux } from '../../../scripts/linux-lite';
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import { authorPhotos } from '../../../scripts/author-photo';
  import { subscribeChatAvatar } from '../../../scripts/chat-avatar';
  import { initialsFor } from '../../../scripts/chats-logic';

  interface Props {
    jid: string;
    name: string;
    onopen: () => void;
  }
  let { jid, name, onopen }: Props = $props();
  let photo = $state('');

  onMount(() => {
    if (!isTauriRuntime()) return;
    const stop = subscribeChatAvatar(jid, (png) => { photo = png ?? ''; });
    const cancel = authorPhotos.request(jid, (png) => { photo = png; });
    return () => { cancel(); stop(); };
  });
</script>

<!-- Atajo de ratón: con teclado y lector de pantalla se usa el nombre. Tamaño fijo: cargar no mueve nada. -->
<button
  type="button"
  data-private
  tabindex="-1"
  aria-hidden="true"
  title={`Ver ficha de ${name}`}
  onclick={onopen}
  class="absolute left-0 top-0 inline-flex h-7 w-7 items-center justify-center overflow-hidden
    rounded-full bg-surface-container-highest font-label text-on-surface"
  style="font-size: 11px"
>
  {#if photo}
    <img src={photo} data-private alt="" decoding={isLinux() ? 'async' : 'auto'} class="h-full w-full object-cover" />
  {:else}
    {initialsFor(name)}
  {/if}
</button>
