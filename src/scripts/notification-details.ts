/** Reglas puras de Ajustes > Notificaciones: sonidos y «No molestar». */
import type {
  DndSchedule,
  NotificationDetails,
  NotificationDetailsInput,
  NotificationKind,
  NotificationTypeSetting,
  SoundChoice,
} from '../types/notifications';

export const KINDS: ReadonlyArray<{ id: NotificationKind; label: string; hint: string }> = [
  { id: 'direct', label: 'Mensajes directos', hint: 'Chats de una persona' },
  { id: 'groups', label: 'Grupos', hint: 'Mensajes en grupos' },
  { id: 'calls', label: 'Llamadas entrantes', hint: 'El tono se repite hasta 60 segundos' },
  { id: 'missed', label: 'Llamadas perdidas', hint: 'Aviso al terminar sin respuesta' },
  { id: 'reactions', label: 'Reacciones', hint: 'A tus mensajes' },
  { id: 'statuses', label: 'Estados nuevos', hint: 'De tus contactos' },
  { id: 'update', label: 'Actualización lista', hint: 'Versión nueva instalada' },
];

/** Elección que abre el selector de archivos en lugar de guardarse. */
export const PICK_FILE = 'pick';

export interface SoundGroup {
  label: string;
  options: Array<{ value: SoundChoice; label: string }>;
}

const BUILTIN = [
  ['mensaje', 'Mensaje'],
  ['marimba', 'Marimba'],
  ['cristal', 'Cristal'],
  ['llamada', 'Tono de llamada'],
] as const;

/** Opciones del selector de sonido de un tipo o de un chat. */
export function soundGroups(
  kind: NotificationKind,
  details: Pick<NotificationDetails, 'custom'>,
  systemSounds: string[],
): SoundGroup[] {
  const own = kind === 'calls' ? 'llamada' : 'mensaje';
  const name = BUILTIN.find(([id]) => id === own)![1];
  const groups: SoundGroup[] = [
    {
      label: 'De la app',
      options: [
        { value: 'default', label: `Predeterminado (${name})` },
        { value: 'none', label: 'Ninguno' },
        ...BUILTIN.filter(([id]) => id !== own).map(([id, label]) => ({ value: `builtin:${id}`, label })),
      ],
    },
    { label: 'Del sistema', options: systemSounds.map((s) => ({ value: `system:${s}`, label: s })) },
    {
      label: 'Mis archivos',
      options: [
        ...details.custom.map((c) => ({ value: `custom:${c.id}`, label: c.label })),
        { value: PICK_FILE, label: 'Elegir archivo…' },
      ],
    },
  ];
  return groups.filter((group) => group.options.length > 0);
}

/** Copia solo lo que Rust admite cambiar de una vez. */
export function toInput(details: NotificationDetails): NotificationDetailsInput {
  const { chatSounds: _chats, custom: _custom, readReceipts: _receipts, ...input } = details;
  return input;
}

export function withType(
  details: NotificationDetails,
  kind: NotificationKind,
  change: Partial<NotificationTypeSetting>,
): NotificationDetails {
  return { ...details, [kind]: { ...details[kind], ...change } };
}

export type DndPreset = '1h' | '8h' | 'tomorrow';
/** «Hasta mañana» termina a esta hora local. */
export const MORNING_HOUR = 8;

/** Segundos Unix en los que termina un «No molestar» temporal. */
export function dndUntil(preset: DndPreset, now: Date): number {
  const seconds = Math.floor(now.getTime() / 1000);
  if (preset === '1h') return seconds + 3600;
  if (preset === '8h') return seconds + 8 * 3600;
  const next = new Date(now);
  next.setDate(next.getDate() + 1);
  next.setHours(MORNING_HOUR, 0, 0, 0);
  return Math.floor(next.getTime() / 1000);
}

const inSchedule = ({ from, to }: DndSchedule, minute: number): boolean =>
  from < to ? minute >= from && minute < to : minute >= from || minute < to;

export function toClock(minutes: number): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

export function fromClock(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes < 1440 ? minutes : null;
}

/** Texto del estado activo, o `null` si ahora se avisa con normalidad. */
export function dndStatus(
  details: Pick<NotificationDetails, 'dndUntil' | 'dndSchedule'>,
  now: Date,
): string | null {
  const { dndUntil: until, dndSchedule: schedule } = details;
  if (until !== null && until * 1000 > now.getTime()) {
    const end = new Date(until * 1000);
    const clock = toClock(end.getHours() * 60 + end.getMinutes());
    const tomorrow = end.toDateString() !== now.toDateString() ? ' de mañana' : '';
    return `No molestar hasta las ${clock}${tomorrow}`;
  }
  if (schedule && inSchedule(schedule, now.getHours() * 60 + now.getMinutes())) {
    return `No molestar hasta las ${toClock(schedule.to)} (horario diario)`;
  }
  return null;
}

/** Quita lo que esté silenciando ahora: el temporal y, si aplica, el horario. */
export function clearDnd(details: NotificationDetails, now: Date): NotificationDetails {
  const active = dndStatus({ dndUntil: null, dndSchedule: details.dndSchedule }, now) !== null;
  return { ...details, dndUntil: null, dndSchedule: active ? null : details.dndSchedule };
}
