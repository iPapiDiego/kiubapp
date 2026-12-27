import type { WaStatusGroup } from '../types/wa';

/** Vigencia de un estado en WhatsApp: 24 horas desde su publicación. */
export const STATUS_TTL_SECONDS = 24 * 60 * 60;

export type StatusTone = 'unseen' | 'seen' | null;

/** El sidecar ya filtra los estados caducados al listar; aquí solo se decide el anillo. */
export function statusGroupTone(group: WaStatusGroup | undefined | null): StatusTone {
  if (!group || group.items.length === 0) return null;
  return group.items.some((item) => !item.viewed) ? 'unseen' : 'seen';
}

/** Estado del anillo para una persona: acento si hay algo nuevo, gris si está todo visto, nada si no hay. */
export function statusToneFor(groups: readonly WaStatusGroup[], jid: string): StatusTone {
  const group = groups.find((entry) => entry.jid === jid);
  return statusGroupTone(group);
}

/** Anillo de la foto: acento si hay estado nuevo, gris si está todo visto, ninguno si no hay. */
export function statusRingClass(tone: StatusTone): string {
  if (tone === 'unseen') {
    return 'ring-2 ring-whatsapp-accent ring-offset-2 ring-offset-surface-container-lowest';
  }
  if (tone === 'seen') {
    return 'ring-2 ring-neutral-500 ring-offset-2 ring-offset-surface-container-lowest';
  }
  return '';
}

/** Nombre accesible propio de la foto, distinto del nombre de la fila o del chat. */
export function statusActionLabel(name: string, tone: StatusTone): string {
  if (tone === 'unseen') return `Ver estado de ${name}, nuevo`;
  if (tone === 'seen') return `Ver estado de ${name}, visto`;
  return `Abrir chat con ${name}`;
}

/** Quita los estados que caducaron y los grupos que se quedan vacíos; conserva la referencia si nada cambió. */
export function expireStatusGroups(
  groups: WaStatusGroup[],
  nowSeconds: number,
): WaStatusGroup[] {
  let changed = false;
  const next: WaStatusGroup[] = [];
  for (const group of groups) {
    const items = group.items.filter(
      (item) => item.timestamp + STATUS_TTL_SECONDS > nowSeconds,
    );
    if (items.length !== group.items.length) changed = true;
    if (items.length === 0) continue;
    next.push(items === group.items ? group : { ...group, items });
  }
  return changed ? next : groups;
}

/** Milisegundos del próximo vencimiento futuro; null si no queda ninguno por caducar. */
export function nextStatusExpiryMs(groups: readonly WaStatusGroup[], nowMs: number): number | null {
  let next: number | null = null;
  for (const group of groups) {
    for (const item of group.items) {
      const expiry = (item.timestamp + STATUS_TTL_SECONDS) * 1000;
      if (expiry > nowMs && (next === null || expiry < next)) next = expiry;
    }
  }
  return next;
}

/** Marca un estado como visto en la foto local, sin pedir nada al sidecar. */
export function markStatusGroupViewed(
  groups: readonly WaStatusGroup[],
  jid: string,
  id: string,
): readonly WaStatusGroup[] {
  let changed = false;
  const next = groups.map((group) => {
    if (group.jid !== jid) return group;
    let itemChanged = false;
    const items = group.items.map((item) => {
      if (item.id !== id || item.viewed) return item;
      itemChanged = true;
      return { ...item, viewed: true };
    });
    if (!itemChanged) return group;
    changed = true;
    return { ...group, items };
  });
  return changed ? next : groups;
}
