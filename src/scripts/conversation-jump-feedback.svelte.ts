import { tick } from 'svelte';
import { JUMP_HIGHLIGHT_MS, JUMP_NOTICE_MS } from './conversation-jump';

/** Resaltado temporal del mensaje citado y aviso de original no cargado. */
export function createJumpFeedback() {
  let highlightKey = $state<string | null>(null);
  let notice = $state('');
  let highlightTimer: ReturnType<typeof setTimeout> | undefined;
  let noticeTimer: ReturnType<typeof setTimeout> | undefined;
  let highlightedNode: HTMLElement | null = null;

  function clearHighlight(): void {
    if (highlightTimer) clearTimeout(highlightTimer);
    highlightTimer = undefined;
    highlightKey = null;
    highlightedNode?.classList.remove('quote-jump-highlight');
    highlightedNode = null;
  }

  function showNotice(): void {
    notice = 'El mensaje original no está cargado';
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice = '';
      noticeTimer = undefined;
    }, JUMP_NOTICE_MS);
  }

  function markHighlightedRow(scroller: HTMLElement | null): void {
    const target = scroller?.querySelector<HTMLElement>('[data-jump-target="true"]');
    if (!target) return;
    const bubble = target.querySelector<HTMLElement>('.glass-bubble-in, .glass-bubble-out')
      ?? target.querySelector<HTMLElement>('.group > div > div')
      ?? target.firstElementChild;
    if (!(bubble instanceof HTMLElement)) return;
    bubble.classList.add('quote-jump-highlight');
    highlightedNode = bubble;
  }

  async function highlight(key: string, scroller: HTMLElement | null): Promise<void> {
    clearHighlight();
    highlightKey = key;
    await tick();
    markHighlightedRow(scroller);
    highlightTimer = setTimeout(() => {
      highlightedNode?.classList.remove('quote-jump-highlight');
      highlightedNode = null;
      highlightKey = null;
      highlightTimer = undefined;
    }, JUMP_HIGHLIGHT_MS);
  }

  function dispose(): void {
    if (highlightTimer) clearTimeout(highlightTimer);
    if (noticeTimer) clearTimeout(noticeTimer);
    highlightedNode?.classList.remove('quote-jump-highlight');
    highlightedNode = null;
  }

  return {
    get highlightKey() { return highlightKey; },
    get notice() { return notice; },
    clearHighlight,
    showNotice,
    highlight,
    dispose,
  };
}
