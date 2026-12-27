import type { QuickReply, QuickReplySaveParams } from '../types/quick-replies';

/** Frontera de persistencia de las frases rápidas (Tauri o memoria en la demo). */
export interface QuickReplyRepository {
  list(): Promise<QuickReply[]>;
  save(params: QuickReplySaveParams): Promise<QuickReply>;
  remove(id: string): Promise<void>;
  order(ids: string[]): Promise<void>;
}

let items: QuickReply[] = [];
let loaded = false;
let loading: Promise<QuickReply[]> | null = null;
let generation = 0;
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of [...listeners]) listener();
}

function copyReply(reply: QuickReply): QuickReply {
  return { id: reply.id, shortcut: reply.shortcut, text: reply.text };
}

function copyList(list: readonly QuickReply[]): QuickReply[] {
  return list.map(copyReply);
}

function publish(next: QuickReply[]): void {
  items = next;
  loaded = true;
  notify();
}

/** Copia actual de la lista; no debe modificarse desde fuera. */
export function quickRepliesSnapshot(): readonly QuickReply[] {
  return items;
}

export function quickRepliesLoaded(): boolean {
  return loaded;
}

export function subscribeQuickReplies(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Pide la lista al repositorio; reutiliza la carga en curso y evita respuestas tardías. */
export function loadQuickReplies(repo: QuickReplyRepository, force = false): Promise<QuickReply[]> {
  if (loaded && !force) return Promise.resolve(copyList(items));
  if (loading) return loading;
  const currentGeneration = generation;
  let listed: Promise<QuickReply[]>;
  try {
    listed = Promise.resolve(repo.list());
  } catch (error) {
    return Promise.reject(error);
  }
  let request: Promise<QuickReply[]>;
  request = listed.then(
    (list) => {
      const next = copyList(Array.isArray(list) ? list : []);
      if (currentGeneration === generation) {
        if (loading === request) loading = null;
        publish(next);
        return copyList(next);
      }
      return next;
    },
    (error) => {
      if (currentGeneration === generation && loading === request) loading = null;
      throw error;
    },
  );
  loading = request;
  return request;
}

/** Guarda una frase y refleja la respuesta en la lista compartida. */
export async function saveQuickReply(
  repo: QuickReplyRepository,
  params: QuickReplySaveParams,
): Promise<QuickReply> {
  const currentGeneration = generation;
  const saved = copyReply(await repo.save(params));
  if (currentGeneration === generation) {
    const index = items.findIndex((item) => item.id === saved.id);
    const next = index >= 0
      ? items.map((item, position) => (position === index ? saved : item))
      : [...items, saved];
    publish(next);
  }
  return saved;
}

/** Borra una frase y la quita de la lista compartida. */
export async function deleteQuickReply(repo: QuickReplyRepository, id: string): Promise<void> {
  const currentGeneration = generation;
  await repo.remove(id);
  if (currentGeneration === generation && items.some((item) => item.id === id)) {
    publish(items.filter((item) => item.id !== id));
  }
}

/** Aplica un orden completo que debe incluir exactamente las frases actuales. */
export async function reorderQuickReplies(repo: QuickReplyRepository, ids: string[]): Promise<void> {
  const byId = new Map(items.map((item) => [item.id, item]));
  const seen = new Set<string>();
  const next: QuickReply[] = [];
  for (const id of ids) {
    const item = byId.get(id);
    if (!item || seen.has(id)) throw new Error('Orden de frases inválido');
    seen.add(id);
    next.push(item);
  }
  if (next.length !== items.length) throw new Error('Orden de frases inválido');
  const currentGeneration = generation;
  await repo.order(ids);
  if (currentGeneration === generation) publish(next);
}

/** Descarta la copia en memoria (bloqueo, cierre de sesión o cambio de cuenta). */
export function clearQuickRepliesCache(): void {
  generation += 1;
  items = [];
  loaded = false;
  loading = null;
  notify();
}
