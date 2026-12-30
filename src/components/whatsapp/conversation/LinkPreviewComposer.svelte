<script lang="ts">
  import { onMount } from 'svelte';
  import { isTauriRuntime } from '../../../lib/platform';
  import { waCancelLinkPreview, waLinkPreview } from '../../../lib/tauri/wa';
  import { currentConversation, onConversationChange, type ChatSelection } from '../../../scripts/conversation-bus';
  import { onAccountChange } from '../../../scripts/account-reset';
  import { firstLink, hasCompleteLinkHost, mayRequestLinkPreview, requestAllowedLinkPreview } from '../../../scripts/link-preview-logic';
  import { LINK_PREVIEW_EVENT, readLinkPreviewPreference, takeLinkPreviewNotice, writeLinkPreviewPreference } from '../../../scripts/link-preview-preference';
  import { beginPendingLinkPreview, cachedLinkPreview, clearLinkPreviewDraft, clearLinkPreviewSession, dismissLinkPreview, ensureLinkPreviewSession, isLinkPreviewDismissed, rememberLinkPreview, setOutgoingLinkPreview, type PendingLinkPreview } from '../../../scripts/link-preview-session';
  import type { OutgoingLinkPreview } from '../../../types/wa';

  interface Props {
    text: string;
    editing: boolean;
    /** Chat de este cuadro; si falta, el chat abierto (un solo panel). */
    chatJid?: string;
    chatKind?: ChatSelection['kind'];
  }
  let { text, editing, chatJid, chatKind }: Props = $props();
  let selected = $state(currentConversation());
  const kindFor = (jid: string): ChatSelection['kind'] => jid.endsWith('@newsletter') ? 'channel'
    : jid.endsWith('@g.us') ? 'group' : 'direct';
  const activeChat = (): { jid: string; kind: ChatSelection['kind'] } | null => {
    if (chatJid) {
      return {
        jid: chatJid,
        kind: chatKind ?? (selected?.jid === chatJid ? selected.kind : kindFor(chatJid)),
      };
    }
    return selected ? { jid: selected.jid, kind: selected.kind } : null;
  };
  let enabled = $state(readLinkPreviewPreference());
  let locked = $state(true);
  let preview = $state<OutgoingLinkPreview | null>(null);
  let loading = $state(false);
  let notice = $state(false);
  let hadContent = !!text.trim();
  let sequence = 0;
  let activeRequest: string | null = null;
  let activePending: PendingLinkPreview | null = null;
  function cancelRequest(force = false): void {
    const pending = activePending; const id = activeRequest;
    if (!pending) {
      activeRequest = null;
      if (id) void waCancelLinkPreview(id).catch(() => {});
      return;
    }
    if (pending.isClaimed() && !force) return;
    activePending = null; activeRequest = null;
    pending.cancel();
  }

  onMount(() => {
    ensureLinkPreviewSession();
    locked = document.documentElement.dataset.locked !== 'false';
    const stopChat = chatJid ? () => {} : onConversationChange((next) => {
      sequence++; cancelRequest(true); setOutgoingLinkPreview(selected?.jid ?? '', null); selected = next;
    });
    const stopAccount = onAccountChange((change) => { if (change.type === 'reset') { clearLinkPreviewSession(); sequence++; cancelRequest(true); preview = null; setOutgoingLinkPreview(activeChat()?.jid ?? '', null); } });
    const onLock = (event: Event) => { sequence++; cancelRequest(true); setOutgoingLinkPreview(activeChat()?.jid ?? '', null); locked = (event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false; if (locked) clearLinkPreviewSession(); };
    const onPreference = (event: Event) => { sequence++; cancelRequest(true); setOutgoingLinkPreview(activeChat()?.jid ?? '', null); enabled = (event as CustomEvent<boolean>).detail; };
    window.addEventListener('shell-lock-changed', onLock);
    window.addEventListener(LINK_PREVIEW_EVENT, onPreference);
    return () => { sequence++; cancelRequest(true); setOutgoingLinkPreview(activeChat()?.jid ?? '', null); stopChat(); stopAccount(); window.removeEventListener('shell-lock-changed', onLock); window.removeEventListener(LINK_PREVIEW_EVENT, onPreference); };
  });

  $effect(() => {
    const value = text; const link = firstLink(value); const active = activeChat();
    const run = ++sequence; preview = null; loading = false;
    if (active) setOutgoingLinkPreview(active.jid, null);
    if (!value.trim() && hadContent && active) clearLinkPreviewDraft(active.jid);
    hadContent = !!value.trim();
    if (!active || !link || !hasCompleteLinkHost(link, value) || !mayRequestLinkPreview({ native: isTauriRuntime(), enabled, locked, editing, kind: active.kind }) || isLinkPreviewDismissed(active.jid, link)) return;
    const jid = active.jid; const kind = active.kind; const target = link;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const stillActive = (): boolean => chatJid ? activeChat()?.jid === jid : currentConversation()?.jid === jid;
    const allowed = () => run === sequence && text === value && stillActive() &&
      readLinkPreviewPreference() && document.documentElement.dataset.locked === 'false' &&
      mayRequestLinkPreview({ native: isTauriRuntime(), enabled, locked, editing, kind: kind });
    const renewAt = (at: number) => {
      timer = setTimeout(() => {
        if (allowed()) request(true);
        else { preview = null; setOutgoingLinkPreview(jid, null); }
      }, Math.max(0, at + 9 * 60_000 - Date.now()));
    };
    function request(silent: boolean): void {
      if (!allowed()) return;
      if (!silent) loading = true;
      const id = crypto.randomUUID(); activeRequest = id;
      const pending = beginPendingLinkPreview(jid, target, id, () => { void waCancelLinkPreview(id).catch(() => {}); });
      activePending = pending;
      if (silent) expiry = setTimeout(() => { if (run === sequence && activeRequest === id) { preview = null; setOutgoingLinkPreview(jid, null); } }, 60_000);
      void requestAllowedLinkPreview({ native: isTauriRuntime(), enabled: readLinkPreviewPreference(), locked: document.documentElement.dataset.locked !== 'false', editing, kind: kind }, () => waLinkPreview(target, id)).then((response) => {
        const result = response?.preview ?? null;
        pending.resolve(result);
        if (!allowed()) return;
        rememberLinkPreview(jid, target, result);
        preview = result; setOutgoingLinkPreview(jid, result);
        if (result) { if (!silent) notice = takeLinkPreviewNotice(); renewAt(Date.now()); }
      }).catch(() => {
        pending.resolve(null);
        if (allowed()) { rememberLinkPreview(jid, target, null); preview = null; setOutgoingLinkPreview(jid, null); }
      }).finally(() => {
        if (expiry) clearTimeout(expiry);
        if (activeRequest === id) { activeRequest = null; activePending = null; }
        if (run === sequence) loading = false;
      });
    }
    const cached = cachedLinkPreview(jid, target);
    if (cached) { preview = cached.preview; setOutgoingLinkPreview(jid, cached.preview); if (cached.preview) renewAt(cached.at); }
    else timer = setTimeout(() => request(false), 600);
    return () => { if (timer) clearTimeout(timer); if (expiry) clearTimeout(expiry); sequence++; cancelRequest(); };
  });
  function dismiss(): void {
    const link = firstLink(text); const active = activeChat();
    if (active && link) dismissLinkPreview(active.jid, link);
    sequence++; cancelRequest(true); preview = null; loading = false; notice = false;
    if (active) setOutgoingLinkPreview(active.jid, null);
  }
</script>

{#if loading || preview}
  <div class="glass-float mb-gutter-xs flex items-start gap-gutter-sm rounded-2xl px-gutter-md py-gutter-sm" aria-live="polite">
    {#if preview?.thumb}<img src={preview.thumb} data-private alt="" class="h-14 w-14 shrink-0 rounded-md object-cover" />{/if}
    <div class="min-w-0 flex-1 text-body-sm text-on-surface-variant">
      {#if loading}<span>Obteniendo vista previa…</span>{/if}
      {#if preview}
        <p data-private class="line-clamp-2 break-words font-semibold text-on-surface">{preview.title}</p>
        {#if preview.description}<p data-private class="line-clamp-2 break-words">{preview.description}</p>{/if}
        <p data-private class="break-all" dir="ltr">{preview.domain}</p>
        {#if notice}<p class="mt-1">Tu equipo visita la página para obtener el título y la imagen; ese sitio puede ver tu dirección IP. <button type="button" class="underline focus-visible:outline-2 focus-visible:outline-primary" onclick={() => { writeLinkPreviewPreference(false); notice = false; }}>Desactivar</button></p>{/if}
      {/if}
    </div>
    <button type="button" aria-label="Quitar vista previa del enlace" title="Quitar vista previa del enlace" onclick={dismiss} class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-primary">×</button>
  </div>
{/if}
