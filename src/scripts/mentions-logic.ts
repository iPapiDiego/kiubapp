import type { MentionPerson } from '../types/people';

export const MENTION_BATCH = 50;
/** `@número` que no forma parte de una dirección ni de otra palabra. */
const MENTION_RE = /(?<![\w@.])@(\d{5,20})(?![\w@])/g;

export type MentionPart = { text: string; person?: MentionPerson };

export function mentionLabel(person: MentionPerson): string {
  return `@${person.me ? 'Tú' : person.name}`;
}

/** Parte un texto en tramos; las menciones conocidas salen con su persona. */
export function splitMentions(text: string, lookup: (id: string) => MentionPerson | null): MentionPart[] {
  const parts: MentionPart[] = [];
  let cursor = 0;
  if (text.includes('@')) {
    for (const match of text.matchAll(MENTION_RE)) {
      const person = lookup(match[1]!);
      if (!person) continue;
      if (match.index > cursor) parts.push({ text: text.slice(cursor, match.index) });
      parts.push({ text: mentionLabel(person), person });
      cursor = match.index + match[0].length;
    }
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor) });
  return parts;
}

/** Texto para citas y vista previa de la lista; el guardado no cambia. */
export function mentionText(text: string, lookup: (id: string) => MentionPerson | null): string {
  return text.includes('@') ? splitMentions(text, lookup).map((part) => part.text).join('') : text;
}

/**
 * Pide los nombres por lotes. `known` puede ser un mapa reactivo: `lookup` solo lee
 * de él y deja la petición para después, así sirve dentro de un `$derived`.
 */
export function createMentionResolver(
  load: (ids: string[]) => Promise<MentionPerson[]>,
  known: Map<string, MentionPerson | null>,
  schedule: (run: () => void) => void = queueMicrotask,
  limit = 500,
) {
  const waiting = new Set<string>();
  const asked = new Set<string>();
  let scheduled = false;
  let paused = false;
  let epoch = 0;

  function flush(): void {
    scheduled = false;
    if (paused) return;
    const ids = [...waiting].slice(0, MENTION_BATCH);
    if (ids.length === 0) return;
    ids.forEach((id) => { waiting.delete(id); asked.add(id); });
    const started = epoch;
    void load(ids).then((people) => {
      if (started !== epoch) return;
      if (known.size + ids.length > limit) { known.clear(); asked.clear(); }
      const found = new Map(people.map((person) => [person.id, person]));
      for (const id of ids) known.set(id, found.get(id) ?? null);
    }, () => {
      if (started === epoch) ids.forEach((id) => asked.delete(id));
    });
    if (waiting.size > 0) run();
  }

  function run(): void {
    if (scheduled || paused) return;
    scheduled = true;
    schedule(flush);
  }

  return {
    lookup(id: string): MentionPerson | null {
      const person = known.get(id);
      if (person !== undefined) return person;
      if (!asked.has(id)) {
        waiting.add(id);
        run();
      }
      return null;
    },
    /** En ahorro no se pide nada: lo que siga a la vista espera a `resume`. */
    pause(): void {
      paused = true;
    },
    resume(): void {
      paused = false;
      if (waiting.size > 0) run();
    },
    release(): void {
      epoch += 1;
      waiting.clear();
      asked.clear();
      known.clear();
    },
  };
}
