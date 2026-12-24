<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import { waChatAction } from '../../../lib/tauri/wa';
  import { MUTE_OPTIONS, runChatAction } from '../../../scripts/chat-actions';
  import { getChatsStore } from '../../../scripts/chats-store.svelte';
  import { conversationHeaderActions } from '../../../scripts/conversation-header';
  import { officialCallError } from '../../../scripts/call-log';
  import { openOfficialCall } from '../../../scripts/f5-data';
  import type { Chat } from '../../../types/wa';
  import Icon from '../../ui/Icon.svelte';
  import InfoSound from './InfoSound.svelte';

  let { chat }: { chat: Chat } = $props();
  const native = isTauriRuntime();
  const store = getChatsStore(native);
  const connected = (): boolean => !native || document.documentElement.dataset.waState === 'connected';
  let choosing = $state(false);
  let online = $state(connected());
  let error = $state('');
  const actions = $derived(conversationHeaderActions(chat));
  /** Sin la fila del chat no se conoce el silencio: no se ofrece el botón. */
  const row = $derived(store.findChat(chat.jid));
  const muted = $derived(row?.muted ?? false);
  const BUTTON = 'flex min-h-14 min-w-16 flex-col items-center justify-center gap-1 rounded-2xl '
    + 'px-gutter-sm font-label text-label-md text-on-surface hover:bg-surface-container-high/50 '
    + 'disabled:cursor-default disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-primary';

  onMount(() => {
    const onState = (): void => { queueMicrotask(() => { online = connected(); }); };
    window.addEventListener('wa-state-change', onState);
    onState();
    return () => window.removeEventListener('wa-state-change', onState);
  });

  async function setMuted(value: boolean, seconds: number | null): Promise<void> {
    choosing = false;
    error = '';
    const done = await runChatAction({
      jid: chat.jid, action: value ? 'mute' : 'unmute', durationS: seconds,
      find: store.findChat, send: native ? waChatAction : null,
    });
    if (!done) error = value ? 'No se pudo silenciar el chat.' : 'No se pudo activar el sonido.';
  }

  async function call(): Promise<void> {
    error = '';
    try {
      await openOfficialCall();
    } catch (reason) {
      error = officialCallError(reason);
    }
  }
</script>

<div class="flex items-start justify-center gap-gutter-sm">
  {#if actions.voiceCall}
    <button type="button" class={BUTTON} onclick={() => void call()}>
      <Icon name="call" class="h-5 w-5 text-primary" />Audio
    </button>
  {/if}
  {#if actions.videoCall}
    <button type="button" class={BUTTON} onclick={() => void call()}>
      <Icon name="videocam" class="h-5 w-5 text-primary" />Video
    </button>
  {/if}
  {#if row && chat.kind !== 'broadcast'}
    <button type="button" class={BUTTON} disabled={!online} aria-expanded={muted ? undefined : choosing}
      title={online ? undefined : 'Sin conexión'}
      onclick={() => (muted ? void setMuted(false, null) : (choosing = !choosing))}>
      <Icon name="volume_off" class="h-5 w-5 text-on-surface-variant" />{muted ? 'Activar sonido' : 'Silenciar'}
    </button>
  {/if}
</div>
{#if choosing && !muted}
  <div role="group" aria-label="Silenciar durante" class="flex flex-wrap justify-center gap-gutter-xs">
    {#each MUTE_OPTIONS as option (option.id)}
      <button type="button" disabled={!online} onclick={() => void setMuted(true, option.seconds)}
        class="glass-button min-h-11 rounded-full px-gutter-md font-label text-label-md text-on-surface
          disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-primary">{option.label}</button>
    {/each}
  </div>
{/if}
{#if row && chat.kind !== 'broadcast' && chat.kind !== 'channel'}
  <InfoSound {chat} />
{/if}
{#if error}
  <p role="alert" class="text-center font-body text-body-sm text-error">{error}</p>
{/if}
