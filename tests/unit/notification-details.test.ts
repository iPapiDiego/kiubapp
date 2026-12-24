import { describe, expect, test } from 'bun:test';
import {
  clearDnd, dndStatus, dndUntil, fromClock, PICK_FILE, soundGroups, toClock, toInput, withType,
} from '../../src/scripts/notification-details';
import type { NotificationDetails } from '../../src/types/notifications';

const on = { enabled: true, sound: 'default' };
const details: NotificationDetails = {
  direct: on, groups: on, calls: on, missed: on, reactions: on, statuses: on, update: on,
  groupsMentionsOnly: false, dndUntil: null, dndSchedule: null,
  chatSounds: { '1@s.whatsapp.net': 'none' },
  custom: [{ id: 'abc', label: 'Campana', ext: 'wav' }],
  readReceipts: true,
};
const at = (hour: number, minute = 0) => new Date(2026, 0, 10, hour, minute);

describe('sonidos', () => {
  test('ofrece ninguno, propios, del sistema y elegir archivo', () => {
    const values = soundGroups('direct', details, ['Ping']).flatMap((g) => g.options.map((o) => o.value));
    expect(values).toEqual([
      'default', 'none', 'builtin:marimba', 'builtin:cristal', 'builtin:llamada',
      'system:Ping', 'custom:abc', PICK_FILE,
    ]);
    expect(soundGroups('calls', details, [])[0]!.options[0]!.label).toContain('Tono de llamada');
  });

  test('al guardar no viajan los datos que gestionan otros comandos', () => {
    const input = toInput(withType(details, 'statuses', { enabled: false }));
    expect(Object.keys(input)).not.toContain('chatSounds');
    expect(Object.keys(input)).not.toContain('custom');
    expect(Object.keys(input)).not.toContain('readReceipts');
    expect(input.statuses).toEqual({ enabled: false, sound: 'default' });
  });
});

describe('No molestar', () => {
  test('1 h, 8 h y hasta mañana a las 8', () => {
    const now = at(22);
    const base = now.getTime() / 1000;
    expect(dndUntil('1h', now)).toBe(base + 3600);
    expect(dndUntil('8h', now)).toBe(base + 8 * 3600);
    expect(dndUntil('tomorrow', now)).toBe(new Date(2026, 0, 11, 8).getTime() / 1000);
  });

  test('se muestra mientras dura, también el horario que cruza la medianoche', () => {
    const night = { ...details, dndSchedule: { from: 23 * 60, to: 7 * 60 } };
    expect(dndStatus(details, at(12))).toBeNull();
    expect(dndStatus(night, at(23, 30))).toContain('07:00');
    expect(dndStatus(night, at(6, 59))).not.toBeNull();
    expect(dndStatus(night, at(7))).toBeNull();
    expect(dndStatus({ ...details, dndUntil: at(13).getTime() / 1000 }, at(12))).toContain('13:00');
  });

  test('un clic quita lo que está activo y respeta un horario que no lo está', () => {
    const night = { ...details, dndUntil: 1, dndSchedule: { from: 23 * 60, to: 7 * 60 } };
    expect(clearDnd(night, at(12)).dndSchedule).not.toBeNull();
    expect(clearDnd(night, at(23, 30)).dndSchedule).toBeNull();
    expect(clearDnd(night, at(12)).dndUntil).toBeNull();
  });

  test('horas', () => {
    expect(toClock(5)).toBe('00:05');
    expect(fromClock('23:00')).toBe(1380);
    expect(fromClock('25:00')).toBeNull();
  });
});
