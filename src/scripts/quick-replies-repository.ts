import { isTauriRuntime } from '../lib/platform';
import {
  quickReplyDelete,
  quickRepliesList,
  quickReplyOrder,
  quickReplySave,
} from '../lib/tauri/quick-replies';
import type { QuickReply, QuickReplySaveParams } from '../types/quick-replies';
import type { QuickReplyRepository } from './quick-replies-store';

/** Repositorio nativo (chats.db cifrada) o de memoria para la vista sin escritorio. */
export function createQuickReplyRepository(native = isTauriRuntime()): QuickReplyRepository {
  if (native) {
    return {
      list: quickRepliesList,
      save: quickReplySave,
      remove: quickReplyDelete,
      order: quickReplyOrder,
    };
  }
  let demo: QuickReply[] = [];
  let seq = 0;
  const copy = (item: QuickReply): QuickReply => ({ ...item });
  return {
    async list() {
      return demo.map(copy);
    },
    async save(params: QuickReplySaveParams) {
      const id = params.id ?? `demo-${++seq}`;
      const next: QuickReply = { id, shortcut: params.shortcut, text: params.text };
      const index = demo.findIndex((item) => item.id === id);
      if (index >= 0) demo = demo.map((item, pos) => (pos === index ? next : item));
      else demo = [...demo, next];
      return copy(next);
    },
    async remove(id: string) {
      demo = demo.filter((item) => item.id !== id);
    },
    async order(ids: string[]) {
      const map = new Map(demo.map((item) => [item.id, item]));
      demo = ids.map((id) => map.get(id)).filter((item): item is QuickReply => Boolean(item)).map(copy);
    },
  };
}
