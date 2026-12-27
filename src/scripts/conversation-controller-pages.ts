import { waMarkRead, waMessagesAround, waMessagesList } from '../lib/tauri/wa';
import type { Message, MessagesListResult, PinnedMessage } from '../types/wa';
import type { ChatSelection } from './conversation-bus';
import { mergeReloadedMessages } from './conversation-cache';
import { demoConversation } from './conversation-demo';
import { chatViewHidden } from './conversation-logic';
import type { OlderPhase } from './conversation-older';
import { retryUntil } from './retry';

const FIRST_PAGE_ATTEMPTS = 4;

/** Revisiones globales: dos controladores nunca comparten el mismo número. */
let revisionSequence = 0;
export function nextRevision(): number {
  revisionSequence += 1;
  return revisionSequence;
}

export interface PagesJournal {
  begin(): () => void;
  replay(value: Message[]): Message[];
}

/** Estado del controlador que leen y escriben las páginas y el marcado de leído. */
export interface ConversationPagesHost {
  native: boolean;
  isActive(): boolean;
  get chat(): ChatSelection | null;
  get locked(): boolean;
  get painted(): boolean;
  get revision(): number;
  set revision(value: number);
  get aroundRevision(): number;
  set aroundRevision(value: number);
  get loadingFirst(): boolean;
  set loadingFirst(value: boolean);
  get loadingOlder(): boolean;
  set loadingOlder(value: boolean);
  get loadError(): boolean;
  set loadError(value: boolean);
  get historical(): boolean;
  set historical(value: boolean);
  get messages(): Message[];
  set messages(value: Message[]);
  get nextBefore(): string | null;
  set nextBefore(value: string | null);
  get pinned(): PinnedMessage | null;
  set pinned(value: PinnedMessage | null);
  get olderPhase(): OlderPhase;
  set olderPhase(value: OlderPhase);
  get pendingRead(): boolean;
  set pendingRead(value: boolean);
  get readOnPaint(): boolean;
  set readOnPaint(value: boolean);
  journal: PagesJournal;
  merge(jid: string, list: Message[]): Message[];
  rememberActive(): void;
}

export type PagesOwnerResolver = (jid: string) => ConversationPagesHost | null;

/** Primera página, recargar, salto a un mensaje y marcado de leído de la conversación activa. */
export function createConversationPages(
  host: ConversationPagesHost,
  resolveOwner?: PagesOwnerResolver,
) {
  const ownerFor = (jid: string): ConversationPagesHost =>
    resolveOwner?.(jid) ?? host;

  function canMarkRead(target: ConversationPagesHost): boolean {
    if (!target.native || !target.chat || target.locked || target.historical || !target.painted) return false;
    if (!target.isActive() || chatViewHidden()) return false;
    return document.visibilityState === 'visible' && document.hasFocus();
  }

  function markReadIfVisibleFor(target: ConversationPagesHost): boolean {
    if (!canMarkRead(target) || !target.chat) return false;
    const jid = target.chat.jid;
    void waMarkRead(jid)
      .then(() => {
        const owner = ownerFor(jid);
        if (owner.chat?.jid === jid) owner.pendingRead = false;
      })
      .catch(() => {});
    return true;
  }

  function markReadIfVisible(): boolean {
    return markReadIfVisibleFor(host);
  }

  function loadFirstPage(current: number, active: ChatSelection): Promise<void> {
    const end = host.journal.begin();
    return fetchFirstPage(current, active).finally(end);
  }

  function stillCurrent(target: ConversationPagesHost, current: number, active: ChatSelection): boolean {
    return target.chat?.jid === active.jid && current === target.revision && !target.locked;
  }

  async function fetchFirstPage(current: number, active: ChatSelection): Promise<void> {
    let result: MessagesListResult;
    try {
      result = await retryUntil(
        () => waMessagesList({ chat_jid: active.jid, limit: 50, before: null }),
        {
          isCancelled: () => !stillCurrent(ownerFor(active.jid), current, active),
          maxAttempts: FIRST_PAGE_ATTEMPTS,
        },
      );
    } catch {
      const target = ownerFor(active.jid);
      if (target.chat?.jid !== active.jid || current !== target.revision) return;
      if (target.loadingFirst) {
        target.loadingFirst = false;
        target.loadError = true;
      }
      return;
    }
    const target = ownerFor(active.jid);
    if (target.chat?.jid !== active.jid || current !== target.revision) return;
    const wasHistorical = target.historical;
    target.historical = false;
    const reloaded = wasHistorical
      ? { messages: result.messages, nextBefore: result.next_before }
      : mergeReloadedMessages(
        target.messages,
        result.messages,
        target.nextBefore,
        result.next_before,
      );
    // La página pudo generarse antes de lo que llegó en vivo mientras tanto.
    target.messages = target.journal.replay(target.merge(active.jid, reloaded.messages));
    target.nextBefore = reloaded.nextBefore;
    target.pinned = result.pinned ?? null;
    target.loadingFirst = false;
    target.loadError = false;
    if (result.messages.length === 0 && !result.next_before) target.olderPhase = 'no_anchor';
    target.rememberActive();
    if (target.painted) {
      if (!markReadIfVisibleFor(target) && !target.isActive()) target.pendingRead = true;
    } else target.readOnPaint = true;
  }

  function retryFirstPage(): void {
    if (!host.native || !host.chat || host.loadingFirst) return;
    const active = host.chat;
    host.loadError = false;
    host.loadingFirst = true;
    const current = host.revision;
    void loadFirstPage(current, active);
  }

  async function recent(): Promise<void> {
    if (!host.chat) return;
    const active = host.chat;
    host.revision = nextRevision();
    if (!host.native) {
      host.historical = false;
      host.messages = host.merge(active.jid, demoConversation(active).messages);
      return;
    }
    host.loadingFirst = true;
    await loadFirstPage(host.revision, active);
  }

  async function around(id: string): Promise<boolean> {
    if (!host.chat) return false;
    const active = host.chat;
    const current = host.revision;
    const request = nextRevision();
    host.aroundRevision = request;
    try {
      const result = await waMessagesAround({ chat_jid: active.jid, message_id: id, limit: 50 });
      const target = ownerFor(active.jid);
      if (current !== target.revision || request !== target.aroundRevision || target.chat?.jid !== active.jid) {
        return false;
      }
      target.revision = nextRevision();
      target.loadingFirst = false;
      target.loadingOlder = false;
      target.loadError = false;
      target.historical = true;
      target.messages = result.messages;
      target.nextBefore = result.next_before;
      return true;
    } catch { return false; }
  }

  return { markReadIfVisible, loadFirstPage, retryFirstPage, recent, around };
}
