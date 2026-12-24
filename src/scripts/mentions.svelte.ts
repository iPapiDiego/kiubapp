import { SvelteMap } from 'svelte/reactivity';
import { isTauriRuntime } from '../lib/platform';
import { waResolveMentions } from '../lib/tauri/people';
import type { MentionPerson } from '../types/people';
import { onSaverChange } from './background-saver';
import { demoMentions } from './demo-people';
import { onMemoryRelease } from './memory-release';
import { createMentionResolver } from './mentions-logic';

const resolver = createMentionResolver(
  async (ids) => (isTauriRuntime() ? (await waResolveMentions(ids)).people : demoMentions(ids)),
  new SvelteMap<string, MentionPerson | null>(),
);
// Primero la pausa: al soltar, lo que está a la vista volvería a pedirse.
onSaverChange((saving) => {
  if (saving) resolver.pause();
  else resolver.resume();
});
onMemoryRelease(() => resolver.release());

/** Persona de un `@número`; null mientras no se sepa. Reactivo. */
export const mentionPerson = (id: string): MentionPerson | null => resolver.lookup(id);
