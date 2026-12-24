import type { GroupDetails, Participant } from '../types/people';

export function fold(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

export function memberName(member: Pick<Participant, 'name' | 'me'>): string {
  if (member.me) return 'Tú';
  return member.name || 'Contacto sin nombre';
}

/** Busca por nombre o número, sin acentos. */
export function filterMembers(members: readonly Participant[], query: string): Participant[] {
  const needle = fold(query.trim());
  if (!needle) return [...members];
  const digits = needle.replace(/[\s+()-]/g, '');
  const numeric = /^\d+$/.test(digits);
  return members.filter((member) => fold(memberName(member)).includes(needle)
    || (numeric && (member.phone ?? '').replace(/\D/g, '').includes(digits)));
}

/** La misma persona puede venir por teléfono o por LID. */
export function findMember(
  group: GroupDetails | null | undefined,
  ids: readonly (string | undefined)[],
): Participant | null {
  const wanted = new Set(ids.filter(Boolean));
  return group?.participants.find((member) => wanted.has(member.jid)
    || (member.alias !== undefined && wanted.has(member.alias))) ?? null;
}

export function roleLabel(group: GroupDetails | null | undefined, member: Participant | null): string | null {
  if (!member) return null;
  if (member.role === 'superadmin' || group?.created_by?.jid === member.jid) return 'Creador del grupo';
  return member.role === 'admin' ? 'Administrador' : null;
}

export function createdLine(group: GroupDetails): string | null {
  const who = group.created_by?.name || group.created_by?.phone;
  const when = group.created_at
    ? new Date(group.created_at * 1000).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })
    : null;
  if (!who && !when) return null;
  return `Creado${who ? ` por ${who}` : ''}${when ? ` el ${when}` : ''}`;
}

/** Filas a pintar de una lista de alto fijo. */
export function visibleRange(scrollTop: number, viewport: number, row: number, count: number, overscan = 4) {
  const start = Math.max(0, Math.min(count, Math.floor(scrollTop / row) - overscan));
  return { start, end: Math.min(count, Math.ceil((scrollTop + viewport) / row) + overscan) };
}
