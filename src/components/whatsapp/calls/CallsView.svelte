<script lang="ts">
  import { onMount } from 'svelte';
  import type { WaCall, WaIncomingCall } from '../../../types/wa';
  import {
    filterCalls,
    groupCallsByChat,
    isGroupCall,
    missedCallCount,
    type CallFilter,
  } from '../../../scripts/calls-logic';
  import { SEARCH_DEBOUNCE_MS, initialsFor } from '../../../scripts/chats-logic';
  import { selectConversation } from '../../../scripts/conversation-bus';
  import {
    loadCalls,
    onIncomingCall,
    openOfficialCall,
    rejectCall,
    whenShellReady,
  } from '../../../scripts/f5-data';
  import CallsListPane from './CallsListPane.svelte';
  import CallDetail from './CallDetail.svelte';

  type Incoming = WaIncomingCall & { callId: string | null };

  let calls = $state<WaCall[]>([]);
  let loading = $state(true);
  let error = $state('');
  let status = $state('');
  let filter = $state<CallFilter>('all');
  let inputQuery = $state('');
  let query = $state('');
  let selectedJid = $state<string | null>(null);
  let now = $state(Math.floor(Date.now() / 1000));
  let incoming = $state<Incoming | null>(null);
  let rejecting = $state(false);

  const filtered = $derived(filterCalls(calls, filter, query));
  const groups = $derived(groupCallsByChat(filtered));
  const missed = $derived(missedCallCount(calls));
  const selected = $derived(groups.find((group) => group.chatJid === selectedJid) ?? null);
  const detailGroup = $derived.by(() => {
    if (!selected) return null;
    const history = filterCalls(calls, 'all').filter(
      (call) => call.chat_jid === selected.chatJid,
    );
    return { ...selected, calls: history, latest: history[0] ?? selected.latest };
  });

  $effect(() => {
    if (groups.length === 0) {
      selectedJid = null;
      return;
    }
    if (!groups.some((group) => group.chatJid === selectedJid)) selectedJid = groups[0]!.chatJid;
  });

  $effect(() => {
    const next = inputQuery.trim();
    if (next === query) return;
    const timer = setTimeout(() => {
      query = next;
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  });

  function handleIncoming(payload: WaIncomingCall): void {
    incoming = { ...payload, callId: null };
    void loadCalls(true)
      .then((list) => {
        calls = list;
        const match = groupCallsByChat(list).find((g) => g.chatJid === payload.chat_jid)?.latest;
        if (incoming && incoming.chat_jid === payload.chat_jid && match) {
          incoming = { ...incoming, callId: match.id };
        }
      })
      .catch(() => {});
  }

  onMount(() => {
    let active = true;
    const stopReady = whenShellReady(() => {
      void loadCalls(true)
        .then((list) => {
          if (active) calls = list;
        })
        .catch(() => {
          if (active) error = 'No se pudieron cargar las llamadas.';
        })
        .finally(() => {
          if (active) loading = false;
        });
    });
    const stopIncoming = onIncomingCall(handleIncoming);
    const clock = setInterval(() => {
      now = Math.floor(Date.now() / 1000);
    }, 60_000);
    return () => {
      active = false;
      stopReady();
      stopIncoming();
      clearInterval(clock);
    };
  });

  async function startCall(): Promise<void> {
    status = '';
    error = '';
    try {
      const opened = await openOfficialCall();
      status = opened ? 'Se abrió WhatsApp oficial para llamar.' : 'Llamada cancelada.';
    } catch {
      error = 'No se pudo abrir WhatsApp oficial.';
    }
  }

  function openChat(): void {
    if (!selected) return;
    window.dispatchEvent(new CustomEvent('shell-navigate', { detail: { section: 'chats' } }));
    selectConversation({
      jid: selected.chatJid,
      name: selected.name,
      kind: isGroupCall(selected.latest) ? 'group' : 'direct',
    });
  }

  async function reject(): Promise<void> {
    if (!incoming || rejecting) return;
    let callId = incoming.callId;
    rejecting = true;
    try {
      if (!callId) {
        const list = await loadCalls(true);
        calls = list;
        callId =
          groupCallsByChat(list).find((g) => g.chatJid === incoming?.chat_jid)?.latest?.id ?? null;
      }
      if (!callId) {
        error = 'No se pudo rechazar la llamada.';
        return;
      }
      await rejectCall(callId);
      incoming = null;
      status = 'Llamada rechazada.';
    } catch {
      error = 'No se pudo rechazar la llamada.';
    } finally {
      rejecting = false;
    }
  }

  function setFilter(next: CallFilter): void {
    filter = next;
  }

  function setQuery(value: string): void {
    inputQuery = value;
  }
</script>

<div class="grid h-full min-h-0 grid-cols-[340px_minmax(0,1fr)]">
  <CallsListPane
    {groups}
    {missed}
    {filter}
    {inputQuery}
    activeJid={selectedJid}
    {now}
    onselect={(jid) => {
      selectedJid = jid;
    }}
    onfilter={setFilter}
    onquery={setQuery}
    onnewcall={startCall}
  />
  {#if loading}
    <main class="flex h-full items-center justify-center bg-surface-container-lowest/20 backdrop-blur-md">
      <p class="text-body-sm text-on-surface-variant">Cargando llamadas…</p>
    </main>
  {:else if detailGroup}
    <CallDetail
      group={detailGroup}
      {now}
      {status}
      {error}
      oncall={startCall}
      onopenchat={openChat}
    />
  {:else}
    <main class="flex h-full items-center justify-center bg-surface-container-lowest/20 backdrop-blur-md">
      <p class="text-body-sm text-on-surface-variant">No hay llamadas que mostrar</p>
    </main>
  {/if}
</div>

{#if incoming}
  <div
    role="alertdialog"
    aria-labelledby="incoming-call-title"
    aria-describedby="incoming-call-desc"
    class="fixed inset-x-0 top-gutter-lg z-40 mx-auto flex w-full max-w-md items-center
      justify-between gap-gutter-md rounded-2xl border border-glass-specular bg-surface-container-lowest
      p-gutter-lg shadow-2xl"
  >
    <div class="flex min-w-0 items-center gap-gutter-md">
      <span
        class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-secondary-container
          font-title text-title-md text-on-secondary-container"
        aria-hidden="true">{initialsFor(incoming.name)}</span
      >
      <div class="min-w-0">
        <p id="incoming-call-title" class="truncate font-title text-title-md text-on-surface">
          {incoming.name}
        </p>
        <p id="incoming-call-desc" class="text-body-sm text-primary">
          {incoming.kind === 'video' ? 'Videollamada entrante' : 'Llamada de voz entrante'}
        </p>
      </div>
    </div>
    <button
      type="button"
      onclick={reject}
      disabled={rejecting}
      class="inline-flex min-h-9 shrink-0 items-center rounded-full bg-error px-gutter-lg
        py-gutter-xs font-label text-label-md text-on-error shadow-sm hover:opacity-95
        disabled:opacity-50"
    >
      {rejecting ? 'Rechazando…' : 'Rechazar'}
    </button>
  </div>
{/if}
