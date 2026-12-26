import { draftGeneration, draftGet, draftUpdate } from '../lib/tauri/wa-drafts';
import { DraftStore } from './conversation-logic';
import { DraftPersistence } from './draft-persistence';
import { clearMentionDrafts, mentionDrafts } from './mentions-state';

/** Almacén de composición y coordinación con el proceso nativo. */
export function createConversationDrafts(native: boolean, current: (jid: string) => boolean, locked: () => boolean) {
  const drafts = new DraftStore();
  const persisted = new DraftPersistence({
    generation: draftGeneration, read: draftGet, write: draftUpdate,
    getText: (jid) => drafts.get(jid), setText: (jid, text) => drafts.set(jid, text),
    getMentions: (jid, text) => mentionDrafts.load(jid, text),
    setMentions: (jid, text, entries) => mentionDrafts.save(jid, text, entries),
    isCurrent: current, isLocked: locked,
    restored: () => window.dispatchEvent(new Event('wa-draft-restored')),
  });
  return {
    get: (jid: string) => drafts.get(jid),
    set: (jid: string, text: string) => { if (native) persisted.set(jid, text); else drafts.set(jid, text); },
    clear: (jid: string) => { clearMentionDrafts(jid); if (native) persisted.clear(jid); else drafts.clear(jid); },
    clearAll: () => { persisted.reset(); drafts.clearAll(); clearMentionDrafts(); },
    open: (jid: string) => { if (native) persisted.open(jid); },
    connected: (jid: string | undefined) => { if (native) persisted.connected(jid); },
    flush: (jid: string) => { if (native) persisted.flush(jid); },
    flushAll: () => { if (native) persisted.flushAll(); },
    start: () => { if (native) void persisted.start(); },
    dispose: () => { if (native) persisted.dispose(); },
  };
}
