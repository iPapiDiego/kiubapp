/** Suscripción ligera para que el indicador refleje el estado sin acoplarse al controlador. */
import type { PresentationSnapshot } from '../types/presentation';

let current: PresentationSnapshot = { active: false, error: null, pending: false };
const listeners = new Set<(snapshot: PresentationSnapshot) => void>();

export function presentationSnapshot(): PresentationSnapshot {
  return current;
}

export function publishPresentation(snapshot: PresentationSnapshot): void {
  current = snapshot;
  for (const listener of [...listeners]) listener(snapshot);
}

export function subscribePresentation(
  listener: (snapshot: PresentationSnapshot) => void,
): () => void {
  listeners.add(listener);
  listener(current);
  return () => {
    listeners.delete(listener);
  };
}
