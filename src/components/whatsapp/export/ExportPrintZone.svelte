<script lang="ts">
  import { dismissExportNotice, exportState } from '../../../scripts/export-print.svelte';
  import { exportNoticeBottom, exportNoticeCenter } from '../../../scripts/export-print-notice';
  import Icon from '../../ui/Icon.svelte';
  import RichText from '../conversation/RichText.svelte';

  const doc = $derived(exportState.document);
  const notice = $derived(exportState.notice);
  let noticeEl = $state<HTMLDivElement | null>(null);
  let noticeBottom = $state<number | undefined>(undefined);
  let noticeLeft = $state<number | undefined>(undefined);

  /** Rectángulos visibles de las barras de selección (normalmente una). */
  function selectionBars(): DOMRect[] {
    if (typeof document === 'undefined') return [];
    const bars: DOMRect[] = [];
    for (const bar of document.querySelectorAll<HTMLElement>('.selection-bar')) {
      if (bar.getClientRects().length === 0) continue;
      const rect = bar.getBoundingClientRect();
      if (rect.height > 0) bars.push(rect);
    }
    return bars;
  }

  // El aviso vive fuera de la conversación: se mide la barra visible y se
  // coloca encima sin taparla, también con texto grande o dos paneles.
  $effect(() => {
    if (!notice || !noticeEl || typeof window === 'undefined') {
      noticeBottom = undefined;
      noticeLeft = undefined;
      return;
    }
    const element = noticeEl;
    let frame = 0;
    const measure = (): void => {
      frame = 0;
      if (!element.isConnected) return;
      const bars = selectionBars();
      const top = bars.length > 0 ? Math.min(...bars.map((bar) => bar.top)) : null;
      noticeBottom = top === null ? undefined : exportNoticeBottom(top, window.innerHeight);
      const center = bars.length === 1
        ? bars[0]!.left + bars[0]!.width / 2
        : null;
      const width = element.getBoundingClientRect().width;
      noticeLeft = exportNoticeCenter(center, window.innerWidth, width);
    };
    const schedule = (): void => {
      if (frame) return;
      if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(measure);
      else measure();
    };
    measure();
    window.addEventListener('resize', schedule);
    const resizer = typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : null;
    const observeBars = (): void => {
      if (!resizer) return;
      resizer.disconnect();
      for (const bar of document.querySelectorAll<HTMLElement>('.selection-bar')) resizer.observe(bar);
    };
    observeBars();
    const shell = document.getElementById('app-shell') ?? document.body;
    const mutations = typeof MutationObserver === 'function'
      ? new MutationObserver(() => {
          observeBars();
          schedule();
        })
      : null;
    mutations?.observe(shell, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'class', 'style'],
    });
    return () => {
      if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      resizer?.disconnect();
      mutations?.disconnect();
    };
  });
</script>

{#if doc}
  <article class="export-print-zone" data-private aria-label={`Exportación de ${doc.chatName}`}>
    <header class="export-header">
      <h1 class="export-chat-name">{doc.chatName}</h1>
      <p class="export-date">Exportado el {doc.exportedAt}</p>
    </header>
    {#each doc.days as day (day.key)}
      <section class="export-day">
        <h2 class="export-day-label">{day.label}</h2>
        {#each day.entries as entry (entry.id)}
          <article class="export-entry{entry.long ? ' export-entry-long' : ''}">
            <header class="export-entry-head">
              <span class="export-author">{entry.author}</span>
              <span class="export-meta">
                {#if entry.forwarded}<span class="export-forwarded">{entry.forwarded}</span>{/if}
                <span class="export-clock">{entry.clock}</span>
                {#if entry.edited}<span class="export-edited">Editado</span>{/if}
              </span>
            </header>
            {#if entry.quoted}
              <blockquote class="export-quote">
                <span class="export-quote-sender" dir="auto">{entry.quoted.sender}</span>
                <span class="export-quote-text" dir="auto">{entry.quoted.text}</span>
              </blockquote>
            {/if}
            {#if entry.photo}
              <figure class="export-photo export-photo-{entry.photo.source}">
                <img src={entry.photo.url} alt={entry.photo.alt} />
              </figure>
            {:else if entry.mediaLine}
              <p class="export-media-line">{entry.mediaLine}</p>
            {/if}
            {#if entry.text}
              <div class="export-text" dir={entry.direction}><RichText text={entry.text} /></div>
            {/if}
            {#if entry.caption}
              <div class="export-text" dir={entry.direction}><RichText text={entry.caption} /></div>
            {/if}
            {#if entry.link}
              <div class="export-link">
                {#if entry.link.title}<span class="export-link-title" dir="auto">{entry.link.title}</span>{/if}
                {#if entry.link.description}<span class="export-link-description" dir="auto">{entry.link.description}</span>{/if}
                <span class="export-link-domain" dir="ltr">{entry.link.domain}</span>
              </div>
            {/if}
            {#if entry.reactions.length > 0}
              <p class="export-reactions" aria-label="Reacciones">
                {#each entry.reactions as reaction (reaction.emoji)}
                  <span class="export-reaction">{reaction.emoji} {reaction.count}</span>
                {/each}
              </p>
            {/if}
          </article>
        {/each}
      </section>
    {/each}
    <footer class="export-footer">
      {doc.count === 1 ? '1 mensaje exportado' : `${doc.count} mensajes exportados`}
    </footer>
  </article>
{/if}

{#if notice}
  <div
    bind:this={noticeEl}
    role="alert"
    data-export-notice
    style={noticeBottom !== undefined
      ? `bottom: ${noticeBottom}px;${noticeLeft !== undefined ? ` left: ${noticeLeft}px;` : ''}`
      : undefined}
    class="export-screen-notice fixed bottom-gutter-lg left-1/2 z-40 flex w-[min(28rem,calc(100vw-2rem))]
      -translate-x-1/2 items-center gap-gutter-sm rounded-2xl bg-error-container px-gutter-md py-gutter-sm
      font-body text-body-sm text-on-error-container shadow-lg"
  >
    <span class="min-w-0 flex-1 text-pretty">{notice.text}</span>
    <button
      type="button"
      aria-label="Descartar aviso"
      onclick={() => dismissExportNotice()}
      class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full
        focus-visible:outline-2 focus-visible:outline-primary"
    >
      <Icon name="close" class="h-4 w-4" />
    </button>
  </div>
{/if}
