import {
  activatePanel, activePanel, singlePanelOpen, type PanelSide,
} from './conversation-bus';
import { startMediaEvents } from './conversation-media-state.svelte';
import { rejectedAttachmentsNotice } from './attachment-errors';
import { chatViewHidden, isReadOnlyKind } from './conversation-logic';
import { SPLIT_WRITE } from './split-flags';
import type { ConversationLifecycleHost } from './conversation-controller-lifecycle';

export interface LivePanel { side: PanelSide; host: ConversationLifecycleHost }
export interface SplitModeControl { blocked(): boolean; sync(): void }

export function canDropFor(panel: LivePanel): boolean {
  if (!SPLIT_WRITE && panel.side === 'right') return false;
  const chat = panel.host.chat;
  return !!chat && panel.host.painted && !panel.host.locked
    && !isReadOnlyKind(chat.kind) && !chatViewHidden();
}

export function activeLivePanel(livePanels: Set<LivePanel>): LivePanel | null {
  for (const panel of livePanels) if (panel.side === activePanel()) return panel;
  return livePanels.values().next().value ?? null;
}

function notifyRejected(host: ConversationLifecycleHost, rejected: unknown[], selected: number): void {
  const notice = rejectedAttachmentsNotice(rejected as never, selected);
  if (notice) host.setActionError(notice);
}

function panelAtPoint(livePanels: Set<LivePanel>, x: number, y: number) {
  for (const panel of livePanels) {
    const chat = panel.host.chat;
    if (!chat) continue;
    const root = panel.host.root?.() as (ParentNode & {
      hidden?: boolean;
      getBoundingClientRect?: () => { left: number; right: number; top: number; bottom: number; width: number; height: number };
    }) | null | undefined;
    const rect = root?.getBoundingClientRect?.();
    if (!rect || root?.hidden === true || rect.right <= rect.left || rect.bottom <= rect.top) continue;
    if (x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom) {
      return { side: panel.side, chatJid: chat.jid, canDrop: canDropFor(panel) };
    }
  }
  return null;
}

function dropRejectedNotice(reason: string): string {
  if (reason === 'other_chat') {
    return 'No se añadieron los archivos: hay adjuntos en espera del otro chat.';
  }
  if (reason === 'read_only') return 'Este panel no acepta archivos.';
  return 'No se añadieron los archivos. Inténtalo de nuevo sobre el chat.';
}

function reportDropRejected(livePanels: Set<LivePanel>, reason: string, chatJid: string | null): void {
  let panel: LivePanel | null = null;
  if (chatJid) {
    for (const candidate of livePanels) {
      if (candidate.host.chat?.jid === chatJid) { panel = candidate; break; }
    }
  }
  panel ??= activeLivePanel(livePanels);
  panel?.host.setActionError(dropRejectedNotice(reason));
}

/** Arrastres y soltados de archivos sobre los paneles de conversación. */
export function startGlobalMedia(
  native: boolean,
  livePanels: Set<LivePanel>,
  splitMode: () => SplitModeControl | null,
): () => void {
  return startMediaEvents(
    native,
    () => {
      const panel = activeLivePanel(livePanels);
      return panel ? canDropFor(panel) : false;
    },
    () => activeLivePanel(livePanels)?.host.chat?.jid ?? null,
    (rejected, selected) => {
      const panel = activeLivePanel(livePanels);
      if (panel) notifyRejected(panel.host, rejected, selected);
    },
    (jid) => {
      const targetJid = jid ?? activeLivePanel(livePanels)?.host.chat?.jid ?? null;
      let found: LivePanel | null = null;
      if (targetJid) {
        for (const panel of livePanels) {
          if (panel.host.chat?.jid === targetJid) { found = panel; break; }
        }
      } else {
        found = activeLivePanel(livePanels);
      }
      if (!found) return null;
      const panel = found;
      return {
        canDrop: () => canDropFor(panel),
        onRejected: (rejected: unknown[], selected: number) => notifyRejected(panel.host, rejected, selected),
      };
    },
    {
      singlePanel: () => singlePanelOpen(),
      panelAt: (x, y) => panelAtPoint(livePanels, x, y),
      activate: (side) => activatePanel(side),
      onDropRejected: (reason, chatJid) => reportDropRejected(livePanels, reason, chatJid),
      blocked: () => splitMode()?.blocked() === true,
      onDragStart: () => splitMode()?.sync(),
    },
  );
}
