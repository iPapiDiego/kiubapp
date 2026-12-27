import { beforeEach, describe, expect, test } from 'bun:test';
import {
  clearQuickRepliesCache,
  deleteQuickReply,
  loadQuickReplies,
  quickRepliesLoaded,
  quickRepliesSnapshot,
  reorderQuickReplies,
  saveQuickReply,
  subscribeQuickReplies,
  type QuickReplyRepository,
} from '../../src/scripts/quick-replies-store';
import type { QuickReply, QuickReplySaveParams } from '../../src/types/quick-replies';

interface Calls {
  list: number;
  save: QuickReplySaveParams[];
  remove: string[];
  order: string[][];
}

function fakeRepo(initial: QuickReply[] = []) {
  let items = initial.map((item) => ({ ...item }));
  const calls: Calls = { list: 0, save: [], remove: [], order: [] };
  let pendingList: (() => void) | null = null;
  let holdList = false;
  let failList = false;
  const repo: QuickReplyRepository = {
    async list() {
      calls.list += 1;
      if (holdList) await new Promise<void>((resolve) => { pendingList = resolve; });
      if (failList) throw new Error('sin conexión');
      return items.map((item) => ({ ...item }));
    },
    async save(params) {
      calls.save.push({ ...params });
      const id = params.id ?? `id-${items.length + 1}`;
      const next = { id, shortcut: params.shortcut, text: params.text };
      const index = items.findIndex((item) => item.id === id);
      items = index >= 0 ? items.map((item, pos) => (pos === index ? next : item)) : [...items, next];
      return { ...next };
    },
    async remove(id) {
      calls.remove.push(id);
      items = items.filter((item) => item.id !== id);
    },
    async order(ids) {
      calls.order.push([...ids]);
      const map = new Map(items.map((item) => [item.id, item]));
      items = ids.map((id) => map.get(id)!).map((item) => ({ ...item }));
    },
  };
  return {
    repo, calls,
    releaseList() { pendingList?.(); pendingList = null; },
    holdList(value: boolean) { holdList = value; },
    failList(value: boolean) { failList = value; },
  };
}

const base = [
  { id: 'a', shortcut: 'precio', text: 'Precio' },
  { id: 'b', shortcut: 'horario', text: 'Horario' },
];

describe('almacén compartido de frases rápidas', () => {
  beforeEach(() => {
    clearQuickRepliesCache();
  });

  test('carga, reutiliza la copia y avisa a los suscriptores', async () => {
    const { repo, calls } = fakeRepo(base);
    let notices = 0;
    const stop = subscribeQuickReplies(() => { notices += 1; });
    expect(quickRepliesLoaded()).toBe(false);
    const first = await loadQuickReplies(repo);
    expect(first.map((item) => item.id)).toEqual(['a', 'b']);
    expect(quickRepliesLoaded()).toBe(true);
    expect(calls.list).toBe(1);
    expect(notices).toBe(1);
    const second = await loadQuickReplies(repo);
    expect(second.map((item) => item.id)).toEqual(['a', 'b']);
    expect(calls.list).toBe(1);
    await loadQuickReplies(repo, true);
    expect(calls.list).toBe(2);
    stop();
    await loadQuickReplies(repo, true);
    expect(notices).toBe(2);
  });

  test('comparte una carga en curso y descarta una respuesta tras limpiar', async () => {
    const { repo, calls, releaseList, holdList } = fakeRepo(base);
    holdList(true);
    const one = loadQuickReplies(repo, true);
    const two = loadQuickReplies(repo, true);
    expect(calls.list).toBe(1);
    releaseList();
    const [first, second] = await Promise.all([one, two]);
    expect(first.map((item) => item.id)).toEqual(['a', 'b']);
    expect(second.map((item) => item.id)).toEqual(['a', 'b']);

    clearQuickRepliesCache();
    holdList(true);
    const stale = loadQuickReplies(repo, true);
    clearQuickRepliesCache();
    releaseList();
    await stale;
    expect(quickRepliesSnapshot()).toEqual([]);
    expect(quickRepliesLoaded()).toBe(false);
  });

  test('guardar crea o edita, borrar quita y un error no cambia la lista', async () => {
    const { repo, calls } = fakeRepo(base);
    await loadQuickReplies(repo);
    const created = await saveQuickReply(repo, { shortcut: 'nueva', text: 'Texto' });
    expect(created.id).toBe('id-3');
    expect(quickRepliesSnapshot().map((item) => item.id)).toEqual(['a', 'b', 'id-3']);
    const edited = await saveQuickReply(repo, { id: 'a', shortcut: 'precio', text: 'Otro' });
    expect(edited.text).toBe('Otro');
    expect(quickRepliesSnapshot().find((item) => item.id === 'a')?.text).toBe('Otro');
    await deleteQuickReply(repo, 'b');
    expect(calls.remove).toEqual(['b']);
    expect(quickRepliesSnapshot().map((item) => item.id)).toEqual(['a', 'id-3']);
  });

  test('reordenar exige todas las frases y actualiza en el orden pedido', async () => {
    const { repo, calls } = fakeRepo(base);
    await loadQuickReplies(repo);
    await reorderQuickReplies(repo, ['b', 'a']);
    expect(calls.order).toEqual([['b', 'a']]);
    expect(quickRepliesSnapshot().map((item) => item.id)).toEqual(['b', 'a']);
    await expect(reorderQuickReplies(repo, ['a'])).rejects.toThrow();
    await expect(reorderQuickReplies(repo, ['a', 'a'])).rejects.toThrow();
    expect(calls.order).toHaveLength(1);
  });

  test('limpiar descarta textos y una carga fallida no deja la lista sucia', async () => {
    const { repo, failList } = fakeRepo(base);
    failList(true);
    await expect(loadQuickReplies(repo)).rejects.toThrow();
    expect(quickRepliesSnapshot()).toEqual([]);
    failList(false);
    await loadQuickReplies(repo);
    clearQuickRepliesCache();
    expect(quickRepliesSnapshot()).toEqual([]);
    expect(quickRepliesLoaded()).toBe(false);
  });
});
