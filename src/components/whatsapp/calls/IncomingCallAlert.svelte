<script lang="ts">
  import { onMount } from 'svelte';
  import type { WaIncomingCall } from '../../../types/wa';
  import { onAccountChange } from '../../../scripts/account-reset';
  import { officialCallError } from '../../../scripts/call-log';
  import {
    onCallEnded,
    onIncomingCall,
    openOfficialCall,
    rejectCall,
  } from '../../../scripts/f5-data';
  import { createIncomingCall } from '../../../scripts/incoming-call';
  import { officialAppInstalled } from '../../../scripts/official-app';
  import CallAvatar from './CallAvatar.svelte';

  // Vive fuera de las secciones: se ve desde cualquiera y sobre Ajustes. No toma
  // el foco, para no interrumpir a quien escribe.
  let incoming = $state<WaIncomingCall | null>(null);
  let busy = $state(false);
  let error = $state('');
  // Sin la app oficial solo quedan «Rechazar» y contestar en el teléfono.
  let officialApp = $state(false);

  const ringing = createIncomingCall((call) => {
    incoming = call;
    busy = false;
    error = '';
  });

  async function act(action: (call: WaIncomingCall) => Promise<void>, failed: (e: unknown) => string) {
    const call = incoming;
    if (!call || busy) return;
    busy = true;
    error = '';
    try {
      await action(call);
    } catch (reason) {
      if (incoming?.call_id === call.call_id) error = failed(reason);
    } finally {
      if (incoming?.call_id === call.call_id) busy = false;
    }
  }

  const reject = () => act(async (call) => {
    await rejectCall(call.call_id);
    ringing.end(call.call_id);
  }, () => 'No se pudo rechazar la llamada.');

  const openOfficial = () => act(async () => { await openOfficialCall(); }, officialCallError);

  onMount(() => {
    void officialAppInstalled().then((installed) => (officialApp = installed));
    const stopIncoming = onIncomingCall((call) => {
      if (document.documentElement.dataset.locked !== 'true') ringing.ring(call);
    });
    const stopEnded = onCallEnded((call) => ringing.end(call.call_id));
    const stopAccount = onAccountChange((change) => {
      if (change.type === 'reset') ringing.close();
    });
    const onLock = (event: Event) => {
      if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) ringing.close();
    };
    window.addEventListener('shell-lock-changed', onLock);
    return () => {
      stopIncoming();
      stopEnded();
      stopAccount();
      window.removeEventListener('shell-lock-changed', onLock);
      ringing.close();
    };
  });
</script>

{#if incoming}
  <div
    role="alertdialog"
    aria-modal="false"
    aria-labelledby="incoming-call-title"
    aria-describedby="incoming-call-desc"
    class="glass-menu fixed inset-x-0 top-gutter-xl z-40 mx-auto flex w-[min(30rem,calc(100%-2rem))]
      flex-col gap-gutter-md rounded-2xl p-gutter-lg text-on-surface shadow-lg"
  >
    <div class="flex min-w-0 items-center gap-gutter-md">
      <CallAvatar
        jid={incoming.chat_jid}
        name={incoming.name}
        group={incoming.chat_jid.endsWith('@g.us')}
        size="sm"
      />
      <div class="min-w-0">
        <p id="incoming-call-title" data-private class="line-clamp-2 break-words font-title text-title-md">{incoming.name}</p>
        <p id="incoming-call-desc" class="text-body-sm text-on-surface-variant">
          {incoming.kind === 'video' ? 'Videollamada entrante' : 'Llamada de voz entrante'}.
          Contesta en tu teléfono
        </p>
      </div>
    </div>
    {#if error}
      <p role="alert" data-private class="text-body-sm text-error">{error}</p>
    {/if}
    <div class="flex flex-wrap justify-end gap-gutter-sm">
      {#if officialApp}
        <button
          type="button"
          onclick={openOfficial}
          disabled={busy}
          class="glass-button inline-flex min-h-9 items-center rounded-full px-gutter-lg
            font-label text-label-md text-on-surface disabled:opacity-50"
        >Abrir WhatsApp oficial</button>
      {/if}
      <button
        type="button"
        onclick={reject}
        disabled={busy}
        class="inline-flex min-h-9 items-center rounded-full bg-error px-gutter-lg font-label
          text-label-md text-on-error shadow-sm hover:opacity-95 disabled:opacity-50"
      >Rechazar</button>
    </div>
  </div>
{/if}
