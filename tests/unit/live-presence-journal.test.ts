import { describe, expect, test } from 'bun:test';
import { conversationStatusText, createLiveJournal } from '../../src/scripts/conversation-logic';

const at = (date: Date): number => date.getTime() / 1000;

describe('estado de la cabecera', () => {
  const now = new Date(2026, 11, 22, 20, 0);
  const seen = (date: Date): string => conversationStatusText(
    'direct', { typing: false, online: false, last_seen: at(date) }, now,
  );

  test('«Escribiendo…» gana a «En línea»', () => {
    expect(conversationStatusText('direct', { typing: true, online: true })).toBe('Escribiendo…');
  });

  test('última vez: hoy, ayer y fecha', () => {
    expect(seen(new Date(2026, 11, 22, 18, 20))).toBe('Últ. vez hoy a las 18:20');
    expect(seen(new Date(2026, 11, 21, 9, 5))).toBe('Últ. vez ayer a las 09:05');
    expect(seen(new Date(2026, 10, 3, 23, 59))).toBe('Últ. vez el 03/11/2026 a las 23:59');
  });

  test('sin dato (sidecar anterior) no se inventa nada', () => {
    expect(conversationStatusText('direct', { typing: false, online: false })).toBe(
      'Cifrado de extremo a extremo',
    );
    expect(conversationStatusText('group', { typing: false, online: null, last_seen: 100 })).toBe(
      'Cifrado de extremo a extremo',
    );
  });
});

describe('eventos en vivo durante una carga', () => {
  test('una respuesta antigua no borra lo que llegó mientras tanto', async () => {
    const journal = createLiveJournal<string[]>();
    let list: string[] = [];
    let answer: (page: string[]) => void = () => {};
    const end = journal.begin();
    const load = new Promise<string[]>((resolve) => { answer = resolve; });
    const incoming = (value: string[]): string[] => [...value.filter((id) => id !== 'nuevo'), 'nuevo'];
    journal.record(incoming);
    list = incoming(list);
    answer(['viejo']);
    const page = await load;
    expect(page).not.toContain('nuevo'); // antes: esto es lo que se pintaba
    list = journal.replay(page);
    end();
    expect(list).toEqual(['viejo', 'nuevo']);
  });

  test('sin carga en curso no se acumula nada', () => {
    const journal = createLiveJournal<string[]>();
    journal.record((value) => [...value, 'x']);
    const end = journal.begin();
    expect(journal.replay([])).toEqual([]);
    journal.record((value) => [...value, 'y']);
    end();
    expect(journal.replay([])).toEqual([]);
  });
});
