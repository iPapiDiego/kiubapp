import type { GroupDetails, MentionPerson, Participant, PersonInfo } from '../types/people';
import type { ChatInfo } from '../types/wa';
import { demoChatMedia } from './chat-media-viewer';
import { demoChatsFor } from './demo-chats';
import { DEMO_GROUP_JID } from './demo-group';

const KNOWN: Participant[] = [
  { jid: 'me@s.whatsapp.net', name: 'Tú', role: 'member', me: true },
  { jid: '34611000001@s.whatsapp.net', name: 'Ana Torres', phone: '+34 611 00 00 01', role: 'superadmin' },
  { jid: '34611000002@s.whatsapp.net', name: 'Luis Vega', phone: '+34 611 00 00 02', role: 'admin' },
  { jid: '900000000000001@lid', name: '', role: 'member' },
  { jid: '34611000004@s.whatsapp.net', name: '+34 611 00 00 04', phone: '+34 611 00 00 04', role: 'member' },
  {
    jid: '34611000005@s.whatsapp.net', name: 'Marta del Carmen Fernández de la Fuente y Villaseñor',
    phone: '+34 611 00 00 05', role: 'member',
  },
];

function members(): Participant[] {
  const large = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('grupo') === 'grande';
  const extra = Array.from({ length: large ? 994 : 4 }, (_, index): Participant => ({
    jid: `346330${String(index).padStart(5, '0')}@s.whatsapp.net`, name: `Persona ${index + 1}`, role: 'member',
  }));
  return [...KNOWN, ...extra];
}

function demoGroup(): GroupDetails {
  return {
    description: 'Planes del sábado.\nReservas en https://example.com/reserva\n'
      + 'Normas: avisad antes del jueves, cada cual paga lo suyo y las fotos se comparten aquí.',
    created_at: 1_700_000_000,
    created_by: KNOWN[1],
    admins_only_send: false,
    admins_only_edit: true,
    community: { jid: '120363000000000009@g.us', name: 'Vecinos del barrio' },
    participants: members(),
  };
}

/** Respuesta de demostración de `chat_info`. */
export async function demoChatInfo(jid: string): Promise<ChatInfo> {
  const chat = [...demoChatsFor(false), ...demoChatsFor(true)].find((item) => item.jid === jid);
  const kind = chat?.kind ?? (jid.endsWith('@g.us') ? 'group' : 'direct');
  const group = jid === DEMO_GROUP_JID || kind === 'group' ? demoGroup() : undefined;
  const direct = kind === 'direct';
  return {
    jid, name: chat?.name ?? '', kind, phone_formatted: direct ? '+34 612 849 320' : null,
    about: direct ? 'Disponible' : null, member_count: group?.participants.length ?? null,
    media_count: (await demoChatMedia(jid)).length, starred_count: 2, group,
    common_groups: direct ? [{ jid: DEMO_GROUP_JID, name: 'Familia' }] : undefined,
    pinned: group ? { id: 'demo-group-1', preview: '¿Quién viene el sábado?' } : undefined,
  };
}

export function demoPersonInfo(jid: string): PersonInfo {
  const member = members().find((item) => item.jid === jid);
  return {
    jid, name: member?.name ?? '', phone: member?.phone, about: member?.name ? 'En el trabajo' : null,
    common_groups: [{ jid: DEMO_GROUP_JID, name: 'Familia' }],
  };
}

export function demoMentions(ids: string[]): MentionPerson[] {
  return ids.flatMap((id) => {
    const member = KNOWN.find((item) => item.jid.split('@')[0] === id && item.name);
    return member ? [{ id, jid: member.jid, name: member.name, phone: member.phone }] : [];
  });
}
