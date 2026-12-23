<script lang="ts">
  import { onMount } from 'svelte';
  import type { WaCall } from '../../../types/wa';
  import { officialCallError } from '../../../scripts/call-log';
  import { startVisibleClock } from '../../../scripts/background-saver';
  import {
    filterCalls,
    groupCallsByChat,
    isGroupCall,
    missedCallCount,
    type CallFilter,
  } from '../../../scripts/calls-logic';
  import { SEARCH_DEBOUNCE_MS } from '../../../scripts/chats-logic';
  import { selectConversation } from '../../../scripts/conversation-bus';
  import {
    loadCalls,
    onCallLog,
    openOfficialCall,
  } from '../../../scripts/f5-data';
  import { accountGeneration, onAccountChange } from '../../../scripts/account-reset';
  import {
    clearMediaCaches,
    isShellReady,
  } from '../../../scripts/media-data';
  import { retryUntil } from '../../../scripts/retry';
  import { watchSectionData } from '../../../scripts/section-lifecycle';
  import CallsListPane from './CallsListPane.svelte';
  import CallDetail from './CallDetail.svelte';

  let calls = $state<WaCall[]>([]);
  let loading = $state(true);
  let error = $state('');
  let status = $state('');
  let filter = $state<CallFilter>('all');
  let inputQuery = $state('');
  let query = $state('');
  let selectedJid = $state<string | null>(null);
  let now = $state(Math.floor(Date.now() / 1000));
  let alive = false;
  let loadSeq = 0;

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
    // Mientras se relee, la llamada elegida se conserva.
    if (loading) return;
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

  function clearView(): void {
    loadSeq += 1;
    calls = [];
    loading = true;
    error = '';
    status = '';
    filter = 'all';
    inputQuery = '';
    query = '';
    selectedJid = null;
  }

  function loadList(force: boolean): Promise<void> {
    if (!alive) return Promise.resolve();
    const generation = accountGeneration();
    const seq = ++loadSeq;
    return retryUntil(() => loadCalls(force), {
      isCancelled: () => !alive || seq !== loadSeq || generation !== accountGeneration()
        || !isShellReady(),
    })
      .then((list) => {
        if (!alive || seq !== loadSeq || generation !== accountGeneration()) return;
        calls = list;
        error = '';
      })
      .catch(() => {
        // Cancelado por bloqueo o cambio de cuenta: se recargará al volver.
      })
      .finally(() => {
        if (
          alive && seq === loadSeq && generation === accountGeneration() && isShellReady()
        ) {
          loading = false;
        }
      });
  }

  /** Si esta lectura invalidó la carga inicial y falló, se repite con reintentos. */
  function recoverList(seq: number): void {
    if (alive && seq === loadSeq && loading && isShellReady()) void loadList(false);
  }

  /** Una llamada nueva o actualizada: se relee la lista. El aviso es global. */
  function refreshCalls(): void {
    if (!alive || document.documentElement.dataset.waState !== 'connected') return;
    const generation = accountGeneration();
    // Numerada como las demás: una lista pedida antes no puede pisar esta.
    const seq = ++loadSeq;
    void loadCalls(true)
      .then((list) => {
        if (!alive || generation !== accountGeneration() || !isShellReady()) return;
        if (seq === loadSeq) {
          calls = list;
          loading = false;
        }
      })
      .catch(() => recoverList(seq));
  }

  onMount(() => {
    alive = true;
    const life = watchSectionData({
      section: 'calls',
      release: clearView,
      unload: () => {
        loadSeq += 1;
        calls = [];
        loading = true;
      },
      restore: () => loadList(false),
      revalidate: () => (loading ? undefined : loadList(false)),
    });
    const stopAccount = onAccountChange((change) => {
      if (!alive) return;
      if (change.type === 'reset') {
        clearMediaCaches();
        clearView();
        return;
      }
      if (isShellReady() && !life.isReleased()) void loadList(true);
    });
    if (isShellReady()) void loadList(false);
    const stopLog = onCallLog(() => {
      if (!life.isReleased()) refreshCalls();
    });
    const stopClock = startVisibleClock(() => { now = Math.floor(Date.now() / 1000); });
    return () => {
      alive = false;
      life.stop();
      stopAccount();
      stopLog();
      stopClock();
    };
  });

  async function startCall(): Promise<void> {
    const generation = accountGeneration();
    status = '';
    error = '';
    try {
      const opened = await openOfficialCall();
      if (!alive || generation !== accountGeneration()) return;
      status = opened ? 'Se abrió WhatsApp oficial para llamar.' : 'Llamada cancelada.';
    } catch (reason) {
      if (!alive || generation !== accountGeneration()) return;
      error = officialCallError(reason);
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
    <main class="glass-main flex h-full items-center justify-center">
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
    <main class="glass-main flex h-full items-center justify-center">
      <p class="text-body-sm text-on-surface-variant">No hay llamadas que mostrar</p>
    </main>
  {/if}
</div>
