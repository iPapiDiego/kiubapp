<script lang="ts">
  import type { Message } from '../../../types/wa';
  import type { PinDuration } from '../../../types/message-actions';
  import { chatActions } from '../../../scripts/chat-actions.svelte';
  import ActionModal from './ActionModal.svelte';

  let { message }: { message: Message } = $props();

  const BUTTON = 'min-h-10 rounded-full px-gutter-lg font-label text-label-md focus-visible:outline-2 '
    + 'focus-visible:outline-offset-2 focus-visible:outline-primary';
  const OPTIONS: readonly { value: PinDuration; label: string }[] = [
    { value: 86400, label: '24 horas' },
    { value: 604800, label: '7 días' },
  ];

  let duration = $state<PinDuration>(604800);
</script>

<ActionModal title="Fijar mensaje">
  <p>Todos en este chat lo verán fijado arriba{chatActions.pinnedId ? ', en lugar del que hay ahora' : ''}.</p>
  <fieldset class="m-0 border-0 p-0">
    <legend class="sr-only">Duración</legend>
    {#each OPTIONS as option (option.value)}
      <label class="flex min-h-11 cursor-pointer items-center gap-gutter-sm rounded-xl px-gutter-sm
        hover:bg-surface-container-high has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary">
        <input type="radio" name="pin-duration" class="h-5 w-5 accent-primary" value={option.value}
          bind:group={duration} />
        <span>{option.label}</span>
      </label>
    {/each}
  </fieldset>
  {#snippet buttons()}
    <button type="button" data-autofocus class="{BUTTON} text-on-surface hover:bg-surface-container-high"
      onclick={() => chatActions.close()}>Cancelar</button>
    <button type="button" class="{BUTTON} bg-primary text-on-primary"
      onclick={() => void chatActions.pin(message, duration)}>Fijar</button>
  {/snippet}
</ActionModal>
