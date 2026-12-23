<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import { authorPhotos } from '../../../scripts/author-photo';
  import { initialsFor } from '../../../scripts/chats-logic';

  interface Props {
    jid: string;
    name: string;
  }
  let { jid, name }: Props = $props();
  let photo = $state('');

  onMount(() => {
    if (!isTauriRuntime()) return;
    return authorPhotos.request(jid, (png) => { photo = png; });
  });
</script>

<!-- Decorativa: el nombre ya se lee dentro de la burbuja. Tamaño fijo: cargar no mueve nada. -->
<span
  aria-hidden="true"
  class="absolute left-0 top-0 inline-flex h-7 w-7 items-center justify-center overflow-hidden
    rounded-full bg-surface-container-highest font-label text-on-surface"
  style="font-size: 11px"
>
  {#if photo}
    <img src={photo} alt="" class="h-full w-full object-cover" />
  {:else}
    {initialsFor(name)}
  {/if}
</span>
