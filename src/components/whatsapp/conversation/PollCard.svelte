<script lang="ts">
  import type { Message } from '../../../types/wa';
  import type { MessagePoll } from '../../../types/rich';
  import { applyPollVote, nextPollSelection, pollBarPercent, pollVotesLabel } from '../../../scripts/rich-poll';
  import { voteInPoll } from '../../../scripts/rich-send';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    message: Message;
    readOnly: boolean;
    onvoted?: (message: Message) => void;
  }
  let { message, readOnly, onvoted }: Props = $props();

  let optimistic = $state<MessagePoll | null>(null);
  let pending = $state(false);
  let error = $state('');
  let pollKey = '';
  let voteToken = 0;

  // La encuesta confirmada del mensaje manda cuando llega una nueva versión.
  $effect.pre(() => {
    const poll = message.poll ?? null;
    const key = poll ? JSON.stringify(poll) : '';
    if (key !== pollKey) {
      pollKey = key;
      optimistic = null;
    }
  });

  const shown = $derived(optimistic ?? message.poll ?? null);

  async function choose(index: number): Promise<void> {
    const current = shown;
    if (!current || pending || readOnly) return;
    const selection = nextPollSelection(current, index);
    const token = ++voteToken;
    optimistic = applyPollVote(current, selection);
    pending = true;
    error = '';
    try {
      const updated = await voteInPoll(message.chat_jid, message.id, selection);
      if (token !== voteToken) return;
      if (!updated.poll) throw new Error('poll_missing');
      optimistic = updated.poll;
      onvoted?.(updated);
    } catch {
      if (token !== voteToken) return;
      optimistic = null;
      error = 'No se pudo votar. Inténtalo de nuevo.';
    } finally {
      if (token === voteToken) pending = false;
    }
  }
</script>

<section
  data-private
  aria-label="Encuesta"
  aria-busy={pending}
  class="flex w-full min-w-0 max-w-72 flex-col gap-gutter-sm text-on-surface"
>
  {#if shown}
    <div class="flex items-start gap-gutter-sm">
      <Icon name="check_box" class="mt-0.5 h-5 w-5 shrink-0 text-primary" />
      <p dir="auto" class="min-w-0 break-words font-label text-label-lg font-semibold">
        {shown.question}
      </p>
    </div>
    <ul class="flex flex-col gap-gutter-xs">
      {#each shown.options as option, index (index)}
        {@const percent = pollBarPercent(option.votes, shown.voters)}
        <li>
          <button
            type="button"
            aria-pressed={option.mine}
            disabled={pending || readOnly}
            onclick={() => void choose(index)}
            class="flex w-full min-w-0 flex-col gap-1 rounded-lg border px-gutter-sm py-1.5
              text-left transition-colors duration-state-change focus-visible:outline-2
              focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-70
              {option.mine
                ? 'border-primary bg-primary/10'
                : 'border-glass-specular/70 hover:bg-surface-container-high/60'}"
          >
            <span class="flex items-center justify-between gap-gutter-sm">
              <span dir="auto" class="flex min-w-0 items-center gap-1.5 break-words font-body text-body-sm">
                {#if option.mine}
                  <Icon name="check_circle" class="h-4 w-4 shrink-0 text-primary" />
                {/if}
                <span class="min-w-0">{option.name}</span>
              </span>
              <span class="shrink-0 font-label text-label-sm tabular-nums text-on-surface-variant">
                {option.votes}
              </span>
            </span>
            <span class="block h-1.5 w-full overflow-hidden rounded-full bg-surface-container-highest" aria-hidden="true">
              <span class="block h-full rounded-full bg-primary" style={`width: ${percent}%`}></span>
            </span>
          </button>
        </li>
      {/each}
    </ul>
    <p class="font-label text-label-sm tabular-nums text-on-surface-variant">
      {pollVotesLabel(shown.voters)}
    </p>
    <p class="font-body text-body-sm text-on-surface-variant">
      Pueden faltar votos anteriores a vincular este equipo.
    </p>
    {#if error}
      <p role="alert" class="font-body text-body-sm text-error">{error}</p>
    {/if}
  {/if}
</section>
