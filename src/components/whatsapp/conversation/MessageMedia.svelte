<script lang="ts">
  import type { Message } from '../../../types/wa';
  import { mediaUnavailable } from '../../../scripts/conversation-media';
  import AudioMedia from './AudioMedia.svelte';
  import DocumentMedia from './DocumentMedia.svelte';
  import ImageMedia from './ImageMedia.svelte';
  import StickerMedia from './StickerMedia.svelte';
  import VideoMedia from './VideoMedia.svelte';

  interface Props {
    message: Message;
    group?: Message[];
  }
  let { message, group }: Props = $props();

  const LABEL: Record<Message['kind'], string> = {
    text: 'Mensaje',
    image: 'Foto',
    video: 'Vídeo',
    audio: 'Audio',
    voice: 'Nota de voz',
    document: 'Documento',
    sticker: 'Sticker',
    location: 'Ubicación',
    live_location: 'Ubicación en vivo',
    contact: 'Contacto',
    poll: 'Encuesta',
    group_invite: 'Invitación a grupo',
    ptv: 'Videomensaje',
    product: 'Producto',
    order: 'Pedido',
    newsletter_invite: 'Invitación a canal',
    event: 'Evento',
    deleted: 'Mensaje eliminado',
    unsupported: 'Mensaje no compatible',
    waiting: 'Esperando el mensaje',
    system: 'Aviso del sistema',
  };
  const photos = $derived(group && group.length > 1 ? group : null);
  const unavailable = $derived(mediaUnavailable(message));
</script>

{#if message.kind === 'unsupported' && message.view_once}
  <div
    class="flex max-w-72 items-center gap-gutter-sm rounded-lg border border-glass-specular/80
      glass-tint [--glass-tint-o:55%] px-gutter-md py-gutter-md"
  >
    <span
      class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full
        bg-primary/15 text-primary"
      aria-hidden="true"
    >
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="none" stroke="currentColor"
        stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M12 3a9 9 0 0 1 0 18" />
        <path d="M12 3a9 9 0 0 0 0 18" stroke-dasharray="2.5 3.5" />
        <path d="M10.5 9.5 12.5 8v8" />
      </svg>
    </span>
    <span class="font-body text-body-sm text-on-surface">
      Mensaje para ver una sola vez. Ábrelo en tu teléfono.
    </span>
  </div>
{:else if unavailable}
  <div
    class="flex max-w-72 items-center gap-gutter-sm rounded-lg border border-glass-specular/80
      glass-tint [--glass-tint-o:55%] px-gutter-md py-gutter-md font-body text-body-sm
      text-on-surface-variant"
  >
    <svg class="h-5 w-5 shrink-0" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path
        d="M21 11.5V6.5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v11c0 1.1.9 2 2 2h7.5l-1.63-1.63-2.78
          2.78L3.1 15.5l1.4-1.4 4.1 4.1z"
      />
    </svg>
    <span>Este archivo ya no está disponible aquí.</span>
  </div>
{:else if message.kind === 'image'}
  {#if photos}
    <div class="grid w-full grid-cols-2 gap-gutter-sm">
      {#each photos as item (item.id)}
        <ImageMedia message={item} variant="tile" />
      {/each}
    </div>
  {:else}
    <ImageMedia {message} variant="single" />
  {/if}
{:else if message.kind === 'video'}
  <VideoMedia {message} />
{:else if message.kind === 'audio' || message.kind === 'voice'}
  <AudioMedia {message} />
{:else if message.kind === 'document'}
  <DocumentMedia {message} />
{:else if message.kind === 'sticker'}
  <StickerMedia {message} />
{:else}
  <div
    class="flex min-w-44 items-center gap-gutter-sm rounded-lg border border-glass-specular/80
      glass-tint [--glass-tint-o:55%] px-gutter-md py-gutter-md"
  >
    <span
      class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full
        bg-primary/15 text-primary"
      aria-hidden="true"
    >
      <svg class="h-5 w-5" viewBox="0 0 24 24" fill="currentColor">
        <path
          d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"
        />
      </svg>
    </span>
    <span class="font-label text-label-md text-on-surface">{LABEL[message.kind]}</span>
  </div>
{/if}
