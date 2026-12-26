import { describe, expect, test } from 'bun:test';
import {
  MentionDraftStore, applyMentionSelection, filterMentionMembers, findMentionQuery,
  mentionLabel, moveMentionIndex, toSendText, updateMentionEntries,
} from '../../src/scripts/mentions-compose';
import type { MentionEntry } from '../../src/scripts/mentions-compose';
import type { Participant } from '../../src/types/people';

const ana: Participant = {
  jid: '34611000001@s.whatsapp.net', name: 'Ana Torres', phone: '+34 611 00 00 01', role: 'admin',
};
const luis: Participant = {
  jid: '900000000000002@lid', name: 'Luis Vega', role: 'member',
};
const alvaro: Participant = {
  jid: '34611000003@s.whatsapp.net', name: 'Álvaro Pérez', phone: '+34 611 00 00 03', role: 'member',
};
const lidOnly: Participant = { jid: '900000000000001@lid', name: '', role: 'member' };
const memberList = [ana, luis, alvaro, lidOnly];

function select(text: string, start: number, caret: number, member: Participant, entries: MentionEntry[] = []) {
  return applyMentionSelection(text, start, caret, member, entries);
}

describe('M1: disparador y filtro de menciones', () => {
  test('solo al inicio o tras un espacio, con consulta sin espacios', () => {
    expect(findMentionQuery('@', 1, true)).toEqual({ start: 0, query: '' });
    expect(findMentionQuery('hola @', 6, true)).toEqual({ start: 5, query: '' });
    expect(findMentionQuery('hola @ana', 9, true)).toEqual({ start: 5, query: 'ana' });
    expect(findMentionQuery('hola @ana', 4, true)).toBeNull();
    expect(findMentionQuery('hola@ana', 8, true)).toBeNull();
    expect(findMentionQuery('hola @ana tor', 12, true)).toBeNull();
    expect(findMentionQuery('correo a@ana.com', 15, true)).toBeNull();
    expect(findMentionQuery('hola @ana', 9, false)).toBeNull();
  });

  test('filtra por nombre o número sin distinguir tildes y encuentra miembros LID', () => {
    expect(filterMentionMembers(memberList, 'alvaro').map((m) => m.jid)).toEqual([alvaro.jid]);
    expect(filterMentionMembers(memberList, 'PEREZ').map((m) => m.jid)).toEqual([alvaro.jid]);
    expect(filterMentionMembers(memberList, '611 00 00 01').map((m) => m.jid)).toEqual([ana.jid]);
    expect(filterMentionMembers(memberList, '34611000003').map((m) => m.jid)).toEqual([alvaro.jid]);
    expect(filterMentionMembers(memberList, '900000000000001').map((m) => m.jid)).toEqual([lidOnly.jid]);
    expect(filterMentionMembers(memberList, 'nadie')).toEqual([]);
  });

  test('dos personas con el mismo nombre se conservan como opciones distintas', () => {
    const twin: Participant = { jid: '34611000009@s.whatsapp.net', name: 'Ana Torres', role: 'member' };
    expect(filterMentionMembers([ana, twin], 'ana torres').map((m) => m.jid)).toEqual([ana.jid, twin.jid]);
  });
});

describe('M2: navegación de la lista', () => {
  test('las flechas recorren en ambos sentidos', () => {
    expect(moveMentionIndex(0, 1, 3)).toBe(1);
    expect(moveMentionIndex(2, 1, 3)).toBe(0);
    expect(moveMentionIndex(0, -1, 3)).toBe(2);
    expect(moveMentionIndex(0, 0, 0)).toBe(-1);
  });
});

describe('M3 y M4: selección, texto visible y envío con MentionedJID', () => {
  test('se ve el nombre pero se envía el número del JID y su mención', () => {
    const chosen = select('hola @an', 5, 8, ana);
    expect(chosen.text).toBe('hola @Ana Torres ');
    expect(chosen.caret).toBe(chosen.text.length);
    expect(mentionLabel(ana)).toBe('@Ana Torres');
    expect(toSendText(chosen.text, chosen.entries)).toEqual({
      text: 'hola @34611000001 ',
      mentions: ['34611000001@s.whatsapp.net'],
    });
  });

  test('miembros LID usan su usuario y @lid como en edit_mentions y resolve_mentions', () => {
    const chosen = select('@lu', 0, 3, luis);
    expect(chosen.text).toBe('@Luis Vega ');
    expect(toSendText(chosen.text, chosen.entries)).toEqual({
      text: '@900000000000002 ',
      mentions: ['900000000000002@lid'],
    });
  });

  test('dos personas con el mismo nombre no se confunden al enviar', () => {
    const twin: Participant = { jid: '34611000009@s.whatsapp.net', name: 'Ana Torres', role: 'member' };
    const first = select('hola @an', 5, 8, ana);
    const second = select('@an', 0, 3, twin);
    const both = select(`${first.text}@an`, first.text.length, first.text.length + 3, twin, first.entries);
    const sent = toSendText(both.text, both.entries);
    expect(sent.text).toBe('hola @34611000001 @34611000009 ');
    expect(sent.mentions).toEqual(['34611000001@s.whatsapp.net', '34611000009@s.whatsapp.net']);
    expect(second.entries[0]?.jid).toBe(twin.jid);
  });

  test('borrar o cambiar el texto de una mención la quita; mover texto antes la conserva', () => {
    const chosen = select('hola @an', 5, 8, ana);
    const start = chosen.entries[0]!.start;
    const edited = `${chosen.text.slice(0, start + 2)}X${chosen.text.slice(start + 3)}`;
    const afterEdit = updateMentionEntries(chosen.entries, chosen.text, edited);
    expect(afterEdit).toEqual([]);
    expect(toSendText(edited, afterEdit).mentions).toEqual([]);

    const deleted = `${chosen.text.slice(0, start + 1)}${chosen.text.slice(start + 2)}`;
    const afterDelete = updateMentionEntries(chosen.entries, chosen.text, deleted);
    expect(afterDelete).toEqual([]);
    expect(toSendText(deleted, afterDelete).mentions).toEqual([]);

    const prefixed = `oye ${chosen.text}`;
    const afterPrefix = updateMentionEntries(chosen.entries, chosen.text, prefixed);
    expect(afterPrefix).toHaveLength(1);
    expect(toSendText(prefixed, afterPrefix)).toEqual({
      text: 'oye hola @34611000001 ',
      mentions: ['34611000001@s.whatsapp.net'],
    });

    const withoutMention = chosen.text.slice(0, start) + chosen.text.slice(start + '@Ana Torres'.length);
    expect(updateMentionEntries(chosen.entries, chosen.text, withoutMention)).toEqual([]);

    const joined = `${chosen.text.slice(0, start + '@Ana Torres'.length)}X${chosen.text.slice(start + '@Ana Torres'.length)}`;
    expect(updateMentionEntries(chosen.entries, chosen.text, joined)).toEqual([]);
    expect(toSendText(joined, updateMentionEntries(chosen.entries, chosen.text, joined)).mentions).toEqual([]);

    const afterSpace = `${chosen.text}X`;
    expect(updateMentionEntries(chosen.entries, chosen.text, afterSpace)).toHaveLength(1);
  });
});

describe('M5: borradores con menciones por chat', () => {
  test('guarda y recupera menciones por chat solo si el texto no cambió', () => {
    const store = new MentionDraftStore();
    const chosen = select('hola @an', 5, 8, ana);
    store.save('g1@g.us', chosen.text, chosen.entries);
    const other = select('@lu', 0, 3, luis);
    store.save('g2@g.us', other.text, other.entries);
    expect(store.load('g1@g.us', chosen.text)).toEqual(chosen.entries);
    expect(store.load('g2@g.us', other.text)).toEqual(other.entries);
    expect(store.load('g1@g.us', 'hola @Ana Torres cambiado')).toEqual([]);
    store.clear('g1@g.us');
    expect(store.load('g1@g.us', chosen.text)).toEqual([]);
    expect(store.load('g2@g.us', other.text)).toHaveLength(1);
    store.clearAll();
    expect(store.size).toBe(0);
  });
});
