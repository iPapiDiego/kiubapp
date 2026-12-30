<script lang="ts">
  import { placeMenuHole, removeMenuHole } from '../../../scripts/menu-holes';
  import { onMount } from 'svelte';
  import type { Message } from '../../../types/wa';
  import type { Sticker } from '../../../types/rich';
  import {
    waStickerImport, waStickerList, waStickerOpen, waStickerSetSaved,
  } from '../../../lib/tauri/rich';
  import { revokeObjectUrl } from '../../../scripts/account-reset';
  import { richErrorMessage, sendSticker, STICKER_FORMAT_ERROR } from '../../../scripts/rich-send';
  import {
    isConfirmedMessageStatus, retryClientIds, watchAccountLock,
  } from '../../../scripts/rich-window';
  import Icon from '../../ui/Icon.svelte';

  interface Props {
    chatJid: string;
    replyTo?: string | null;
    onclose: () => void;
    onsent?: (message: Message) => void;
    onerror?: (message: string) => void;
  }
  let { chatJid, replyTo, onclose, onsent, onerror }: Props = $props();

  const ids = retryClientIds();

  let panelEl = $state<HTMLElement | null>(null);
  let tab = $state<'recent' | 'saved'>('recent');
  let recent = $state.raw<Sticker[]>([]);
  let saved = $state.raw<Sticker[]>([]);
  let loading = $state(true);
  let importing = $state(false);
  let sendingId = $state<string | null>(null);
  let error = $state('');
  let motionReduced = $state(false);
  let sources = $state<Record<string, string>>({});
  let openedJid = chatJid;

  const visible = new Set<string>();
  const loadingIds = new Set<string>();
  let session = 0;
  let alive = true;
  let closing = false;
  let aborted = false;
  let mediaQuery: MediaQueryList | null = null;

  const list = $derived(tab === 'saved' ? saved : recent);
  const EMPTY = 'Aún no hay stickers';

  function releaseSticker(id: string): void {
    visible.delete(id);
    const url = sources[id];
    if (url === undefined) return;
    revokeObjectUrl(url);
    const next = { ...sources };
    delete next[id];
    sources = next;
  }

  function releaseAll(): void {
    session += 1;
    for (const id of Object.keys(sources)) revokeObjectUrl(sources[id]);
    sources = {};
    visible.clear();
    loadingIds.clear();
  }

  function close(): void {
    if (closing) return;
    closing = true;
    releaseAll();
    onclose();
  }

  async function loadImage(id: string): Promise<void> {
    if (sources[id] !== undefined || loadingIds.has(id)) return;
    loadingIds.add(id);
    const current = session;
    try {
      const source = await waStickerOpen(id);
      if (current !== session || !visible.has(id) || !source?.url) {
        revokeObjectUrl(source?.url);
        return;
      }
      sources = { ...sources, [id]: source.url };
    } catch {
      // Se reintenta si el sticker vuelve a entrar en pantalla.
    } finally {
      loadingIds.delete(id);
    }
  }

  /** Carga solo lo visible y suelta la imagen al salir de la vista o desaparecer. */
  function visibility(node: HTMLElement, id: string) {
    const show = (): void => {
      visible.add(id);
      void loadImage(id);
    };
    const hide = (): void => {
      releaseSticker(id);
    };
    if (typeof IntersectionObserver === 'undefined') {
      show();
      return { destroy() { hide(); } };
    }
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) show();
        else hide();
      }
    }, { root: panelEl ?? null, rootMargin: '40px' });
    observer.observe(node);
    return {
      destroy() {
        observer.disconnect();
        hide();
      },
    };
  }

  /** En «reducir movimiento» un sticker animado se pinta quieto en un lienzo. */
  function stillFrame(canvas: HTMLCanvasElement, src: string) {
    const image = new Image();
    image.decoding = 'async';
    image.onload = () => {
      const context = canvas.getContext('2d');
      if (!context) return;
      context.clearRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
    };
    image.src = src;
    return {
      destroy() {
        image.onload = null;
      },
    };
  }

  async function refresh(): Promise<void> {
    const current = session;
    loading = true;
    try {
      const result = await waStickerList();
      if (current !== session) return;
      recent = Array.isArray(result?.recent) ? result.recent : [];
      saved = Array.isArray(result?.saved) ? result.saved : [];
    } catch (caught) {
      if (current !== session) return;
      error = richErrorMessage(caught, 'No se pudieron cargar los stickers.');
    } finally {
      if (current === session) loading = false;
    }
  }

  async function importSticker(): Promise<void> {
    if (importing || sendingId) return;
    importing = true;
    error = '';
    try {
      const sticker = await waStickerImport();
      if (!sticker) return;
      saved = [sticker, ...saved.filter((item) => item.id !== sticker.id)];
      tab = 'saved';
    } catch (caught) {
      error = richErrorMessage(caught, STICKER_FORMAT_ERROR);
    } finally {
      importing = false;
    }
  }

  async function toggleSaved(sticker: Sticker): Promise<void> {
    if (importing || sendingId) return;
    error = '';
    const next = !sticker.saved;
    try {
      await waStickerSetSaved(sticker.id, next);
      recent = recent.map((item) => (item.id === sticker.id ? { ...item, saved: next } : item));
      saved = next
        ? [ { ...sticker, saved: true }, ...saved.filter((item) => item.id !== sticker.id) ]
        : saved.filter((item) => item.id !== sticker.id);
    } catch (caught) {
      error = richErrorMessage(caught, 'No se pudo actualizar el sticker.');
    }
  }

  async function send(sticker: Sticker): Promise<void> {
    if (sendingId !== null) return;
    const jid = chatJid;
    const reply = replyTo ?? null;
    const key = JSON.stringify(['sticker', jid, reply, sticker.id]);
    const clientId = ids.clientFor(key);
    sendingId = sticker.id;
    error = '';
    try {
      const sent = await sendSticker(jid, clientId, {
        sticker_id: sticker.id,
        reply_to: reply,
      });
      if (aborted || !sent) return;
      if (sent.status === 'failed') {
        ids.markFailed(key, clientId, sent);
        const message = richErrorMessage(new Error('failed'));
        if (alive) error = message;
        onerror?.(message);
        return;
      }
      if (!isConfirmedMessageStatus(sent.status)) {
        ids.forget(key);
        const message = richErrorMessage(new Error('unconfirmed'));
        if (alive) error = message;
        onerror?.(message);
        return;
      }
      ids.markSent(key, clientId);
      if (alive) {
        recent = [{ ...sticker, saved: saved.some((item) => item.id === sticker.id) }, ...recent.filter((item) => item.id !== sticker.id)];
      }
      onsent?.(sent);
    } catch (caught) {
      if (aborted) return;
      ids.markFailed(key, clientId);
      const message = richErrorMessage(caught);
      if (alive) error = message;
      onerror?.(message);
    } finally {
      if (sendingId === sticker.id) sendingId = null;
    }
  }

  function onKey(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  }

  /** Saca el panel del `form` con `backdrop-filter` para que el desenfoque sea real. */
  function teleport(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  function portal(node: HTMLElement) {
    const anchor = node.parentElement;
    function place(): void {
      const rect = anchor?.getBoundingClientRect();
      if (!rect) return;
      const margin = 8;
      const left = Math.min(Math.max(rect.left, margin), Math.max(margin, window.innerWidth - node.offsetWidth - margin));
      const bottom = Math.min(window.innerHeight - rect.top + 8, Math.max(margin, window.innerHeight - node.offsetHeight - margin));
      node.style.left = `${left}px`;
      node.style.bottom = `${bottom}px`;
      placeMenuHole(node);
    }
    document.body.appendChild(node);
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return {
      destroy() {
        window.removeEventListener('resize', place);
        window.removeEventListener('scroll', place, true);
        removeMenuHole(node);
        node.remove();
      },
    };
  }

  onMount(() => {
    void refresh();
    if (typeof window.matchMedia === 'function') {
      mediaQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
      motionReduced = mediaQuery.matches;
      mediaQuery.addEventListener?.('change', onChangeMotion);
    }
    const stopWatch = watchAccountLock(() => { aborted = true; close(); });
    return () => {
      alive = false;
      closing = true;
      stopWatch();
      mediaQuery?.removeEventListener?.('change', onChangeMotion);
      releaseAll();
    };
  });

  function onChangeMotion(event: MediaQueryListEvent): void {
    motionReduced = event.matches;
  }

  // Cambiar de chat con el panel abierto lo cierra.
  $effect(() => {
    if (chatJid !== openedJid) {
      openedJid = chatJid;
      close();
    }
  });
</script>

<svelte:window onkeydown={onKey} />

<button
  type="button"
  tabindex="-1"
  aria-label="Cerrar stickers"
  oncontextmenu={(event) => { event.preventDefault(); close(); }}
  use:teleport
  class="fixed inset-0 z-[65] cursor-default"
  onclick={close}
></button>

<div
  bind:this={panelEl}
  use:portal
  role="dialog"
  aria-label="Stickers"
  class="glass-menu fixed z-[70] flex w-80 max-w-[calc(100vw-1rem)] flex-col gap-gutter-sm rounded-2xl p-gutter-md shadow-2xl"
>
  <header class="flex items-center justify-between gap-gutter-sm">
    <h2 class="font-label text-label-lg text-on-surface">Stickers</h2>
    <div class="flex items-center gap-gutter-xs">
      <button
        type="button"
        disabled={importing || sendingId !== null}
        onclick={() => void importSticker()}
        class="inline-flex min-h-9 items-center gap-1 rounded-full border border-glass-specular/80 px-gutter-sm font-label text-label-sm text-primary hover:bg-surface-container-high/70 focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
      >
        <Icon name="add" class="h-4 w-4" />
        Añadir sticker
      </button>
      <button
        type="button"
        aria-label={sendingId ? 'Cerrar' : 'Cerrar stickers'}
        title={sendingId ? 'Cerrar' : 'Cerrar stickers'}
        onclick={close}
        class="inline-flex h-9 w-9 items-center justify-center rounded-full text-on-surface hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Icon name="close" class="h-4 w-4" />
      </button>
    </div>
  </header>

  <div class="flex items-center gap-gutter-xs" role="tablist" aria-label="Apartados de stickers">
    <button
      type="button"
      role="tab"
      aria-selected={tab === 'recent'}
      onclick={() => { tab = 'recent'; }}
      class="min-h-8 flex-1 rounded-full px-gutter-sm font-label text-label-md transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary {tab === 'recent'
        ? 'bg-secondary-container text-on-secondary-container shadow-sm'
        : 'text-on-surface-variant hover:bg-surface-container-high'}"
    >Recientes</button>
    <button
      type="button"
      role="tab"
      aria-selected={tab === 'saved'}
      onclick={() => { tab = 'saved'; }}
      class="min-h-8 flex-1 rounded-full px-gutter-sm font-label text-label-md transition-colors duration-state-change focus-visible:outline-2 focus-visible:outline-primary {tab === 'saved'
        ? 'bg-secondary-container text-on-secondary-container shadow-sm'
        : 'text-on-surface-variant hover:bg-surface-container-high'}"
    >Guardados</button>
  </div>

  {#if sendingId !== null}
    <p role="status" aria-live="polite" class="font-body text-body-sm text-on-surface-variant">Se está enviando; puedes cerrar esta ventana</p>
  {/if}
  {#if error}
    <p role="alert" class="font-body text-body-sm text-error">{error}</p>
  {/if}

  {#if loading}
    <p role="status" class="py-gutter-lg text-center font-body text-body-sm text-on-surface-variant">Cargando…</p>
  {:else if list.length === 0 && !error}
    <p class="py-gutter-lg text-center font-body text-body-sm text-on-surface-variant">{EMPTY}</p>
  {:else if list.length > 0}
    <div data-private class="scrollbar-overlay grid max-h-64 grid-cols-3 gap-gutter-xs overflow-y-auto pr-0.5">
      {#each list as sticker (sticker.id)}
        <div class="relative">
          <button
            type="button"
            use:visibility={sticker.id}
            disabled={sendingId === sticker.id}
            aria-label="Enviar sticker"
            title="Enviar sticker"
            onclick={() => void send(sticker)}
            class="flex aspect-square w-full items-center justify-center overflow-hidden rounded-xl border border-glass-specular/70 p-1 transition-colors duration-state-change hover:bg-surface-container-high/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-50"
          >
            {#if sources[sticker.id]}
              {#if sticker.animated && motionReduced}
                <canvas
                  use:stillFrame={sources[sticker.id]}
                  width={Math.max(1, sticker.width)}
                  height={Math.max(1, sticker.height)}
                  class="h-full w-full object-contain"
                  aria-hidden="true"
                ></canvas>
              {:else}
                <img
                  src={sources[sticker.id]}
                  alt=""
                  draggable="false"
                  class="h-full w-full object-contain"
                />
              {/if}
            {:else}
              <span class="h-7 w-7 rounded-full bg-surface-container-highest motion-safe:animate-pulse" aria-hidden="true"></span>
            {/if}
          </button>
          <button
            type="button"
            aria-label={sticker.saved ? 'Quitar de guardados' : 'Guardar sticker'}
            title={sticker.saved ? 'Quitar de guardados' : 'Guardar sticker'}
            disabled={importing || sendingId !== null}
            onclick={() => void toggleSaved(sticker)}
            class="absolute right-0.5 top-0.5 inline-flex h-7 w-7 items-center justify-center rounded-full bg-surface-container-lowest/90 text-primary shadow-sm hover:bg-surface-container-high focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50"
          >
            <Icon name={sticker.saved ? 'star_fill' : 'star'} class="h-3.5 w-3.5" />
          </button>
        </div>
      {/each}
    </div>
  {/if}
</div>
