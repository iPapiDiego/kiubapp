import { describe, expect, test } from 'bun:test';
import {
  MAX_QUICK_REPLY_SHORTCUT,
  MAX_QUICK_REPLY_TEXT,
  filterQuickReplies,
  findQuickReplyQuery,
  foldQuickText,
  formatQuickReplyDate,
  formatQuickReplyTime,
  hasQuickReplyShortcut,
  isValidQuickReplyText,
  isValidQuickShortcut,
  moveQuickReplyIndex,
  normalizeQuickShortcut,
  quickReplyName,
  quickReplySlash,
  renderQuickReplyText,
} from '../../src/scripts/quick-replies';
import type { QuickReply } from '../../src/types/quick-replies';

const reply = (id: string, shortcut: string, text: string): QuickReply => ({ id, shortcut, text });

describe('validación de frases rápidas', () => {
  test('atajo de 1 a 32 letras, números, guion o guion bajo', () => {
    for (const ok of ['precio', 'Promo_2', 'café-1', 'a', 'a'.repeat(MAX_QUICK_REPLY_SHORTCUT)]) {
      expect(isValidQuickShortcut(ok)).toBe(true);
    }
    for (const bad of [
      '', 'a'.repeat(MAX_QUICK_REPLY_SHORTCUT + 1), 'con espacio', '/precio', 'precio.uno',
      'precio!', 'mañana?', 'dos/palabras',
    ]) {
      expect(isValidQuickShortcut(bad), bad).toBe(false);
    }
  });

  test('normaliza espacios y barra inicial opcional', () => {
    expect(normalizeQuickShortcut('  /precio  ')).toBe('precio');
    expect(normalizeQuickShortcut('//catalogo')).toBe('catalogo');
    expect(normalizeQuickShortcut('horario')).toBe('horario');
    expect(quickReplySlash('precio')).toBe('/precio');
  });

  test('texto no vacío de hasta 4.000 caracteres contando puntos de código', () => {
    expect(isValidQuickReplyText('Hola')).toBe(true);
    expect(isValidQuickReplyText('Línea 1\nLínea 2')).toBe(true);
    expect(isValidQuickReplyText('😊'.repeat(MAX_QUICK_REPLY_TEXT))).toBe(true);
    expect(isValidQuickReplyText('  \n\t ')).toBe(false);
    expect(isValidQuickReplyText('😊'.repeat(MAX_QUICK_REPLY_TEXT + 1))).toBe(false);
  });

  test('atajo repetido sin distinguir mayúsculas ni tildes, salvo la propia frase', () => {
    const items = [reply('a', 'precio', 'Precio'), reply('b', 'café', 'Café')];
    expect(hasQuickReplyShortcut(items, 'PRECIO')).toBe(true);
    expect(hasQuickReplyShortcut(items, 'cafe')).toBe(true);
    expect(hasQuickReplyShortcut(items, 'Cafe\u0301'.normalize('NFD'))).toBe(true);
    expect(hasQuickReplyShortcut(items, 'precio', 'a')).toBe(false);
    expect(hasQuickReplyShortcut(items, 'horario')).toBe(false);
    expect(foldQuickText('Árbol')).toBe('arbol');
  });
});

describe('lista de frases con barra en el cuadro', () => {
  test('abre al principio o tras un espacio, nunca dentro de palabra, URL, fecha o ruta', () => {
    expect(findQuickReplyQuery('/', 1)).toEqual({ start: 0, query: '' });
    expect(findQuickReplyQuery('/pre', 4)).toEqual({ start: 0, query: 'pre' });
    expect(findQuickReplyQuery('hola /precio', 12)).toEqual({ start: 5, query: 'precio' });
    expect(findQuickReplyQuery('hola\n/precio', 12)).toEqual({ start: 5, query: 'precio' });
    expect(findQuickReplyQuery('hola/precio', 11)).toBeNull();
    expect(findQuickReplyQuery('https://ejemplo.com', 19)).toBeNull();
    expect(findQuickReplyQuery('26/12/2026', 10)).toBeNull();
    expect(findQuickReplyQuery('src/scripts', 11)).toBeNull();
    expect(findQuickReplyQuery('/usr/bin', 8)).toBeNull();
    expect(findQuickReplyQuery('hola /precio', 2)).toBeNull();
    expect(findQuickReplyQuery('/precio', -1)).toBeNull();
    expect(findQuickReplyQuery('/precio', 99)).toBeNull();
    expect(findQuickReplyQuery('/precio.', 8)).toBeNull();
    expect(findQuickReplyQuery('/' + 'a'.repeat(65), 66)).toBeNull();
  });

  test('filtra por atajo y texto sin distinguir mayúsculas ni tildes, conservando el orden', () => {
    const items = [
      reply('1', 'precio', 'Te paso el catálogo'),
      reply('2', 'catalogo', 'Precios y ofertas'),
      reply('3', 'cafe', 'Nos vemos en el café'),
    ];
    expect(filterQuickReplies(items, '').map((item) => item.id)).toEqual(['1', '2', '3']);
    expect(filterQuickReplies(items, 'PREC').map((item) => item.id)).toEqual(['1', '2']);
    expect(filterQuickReplies(items, 'catalogo').map((item) => item.id)).toEqual(['1', '2']);
    expect(filterQuickReplies(items, 'cafe').map((item) => item.id)).toEqual(['3']);
    expect(filterQuickReplies(items, 'inexistente')).toEqual([]);
  });

  test('mueve el índice activo con vueltas', () => {
    expect(moveQuickReplyIndex(0, 1, 3)).toBe(1);
    expect(moveQuickReplyIndex(2, 1, 3)).toBe(0);
    expect(moveQuickReplyIndex(0, -1, 3)).toBe(2);
    expect(moveQuickReplyIndex(-1, 1, 3)).toBe(0);
    expect(moveQuickReplyIndex(0, 1, 0)).toBe(-1);
  });
});

describe('sustitución de variables en la frase', () => {
  const now = new Date(2026, 11, 26, 9, 5, 0);

  test('cambia {nombre}, {fecha} y {hora}, también repetidas', () => {
    const rendered = renderQuickReplyText(
      'Hola {nombre}, hoy {fecha} a las {hora}.\n{nombre}, te espero',
      { name: 'Ana Torres', now },
    );
    expect(rendered).toBe('Hola Ana Torres, hoy 26/12/2026 a las 09:05.\nAna Torres, te espero');
    expect(formatQuickReplyDate(now)).toBe('26/12/2026');
    expect(formatQuickReplyTime(now)).toBe('09:05');
  });

  test('en un grupo usa el nombre del grupo', () => {
    expect(renderQuickReplyText('Aviso para {nombre}: {hora}', { name: 'Vecinos del barrio', now }))
      .toBe('Aviso para Vecinos del barrio: 09:05');
  });

  test('un nombre que solo es número queda vacío sin espacios raros', () => {
    expect(quickReplyName('+34 611 00 00 01')).toBe('');
    expect(quickReplyName('34611000001')).toBe('');
    expect(quickReplyName('  ')).toBe('');
    expect(quickReplyName('Ana Torres')).toBe('Ana Torres');
    expect(renderQuickReplyText('Hola {nombre}, ¿qué tal?', { name: '+34 611 00 00 01' }))
      .toBe('Hola, ¿qué tal?');
    expect(renderQuickReplyText('Hola {nombre}!', { name: '34611000001' })).toBe('Hola!');
    expect(renderQuickReplyText('Hola, {nombre}!', { name: '+34 611 00 00 01' })).toBe('Hola!');
    expect(renderQuickReplyText('{nombre}: precio', { name: '+34 611 00 00 01' })).toBe('precio');
    expect(renderQuickReplyText('{nombre} (gracias)', { name: '+1 555' })).toBe('(gracias)');
    expect(renderQuickReplyText('{nombre}', { name: '' })).toBe('');
    expect(renderQuickReplyText('  Hola   {nombre}  ', { name: '' })).toBe('  Hola');
  });

  test('con {nombre} vacío solo se limpia lo pegado a él; el resto sale idéntico', () => {
    expect(renderQuickReplyText('Gracias :)', { name: '+34 611 00 00 01' })).toBe('Gracias :)');
    expect(renderQuickReplyText('Hola   mundo  :)\n\n  fin', { name: '' }))
      .toBe('Hola   mundo  :)\n\n  fin');
    expect(renderQuickReplyText(
      '  Hola {nombre}!\n\n    Detalle  con  espacios\n\tGracias :)',
      { name: '+34 611 00 00 01' },
    )).toBe('  Hola!\n\n    Detalle  con  espacios\n\tGracias :)');
    expect(renderQuickReplyText(
      '  - {nombre}\n\n    - {fecha} a las {hora}\n\nGracias :)',
      { name: '', now },
    )).toBe('  -\n\n    - 26/12/2026 a las 09:05\n\nGracias :)');
    // Con nombre de verdad no se limpia ningún espacio ni formato.
    expect(renderQuickReplyText('  Hola   {nombre},  gracias :)\n\n', { name: 'Ana' }))
      .toBe('  Hola   Ana,  gracias :)\n\n');
  });

  test('un nombre con $ o con variables no se reinterpreta ni se sustituye dos veces', () => {
    for (const name of ['A$$B', 'A$&B', "A$`B", "A$'B", 'A $1 B']) {
      expect(renderQuickReplyText('Hola {nombre}', { name, now })).toBe(`Hola ${name}`);
    }
    expect(renderQuickReplyText('{nombre} / {fecha}', { name: 'Ana {fecha}', now }))
      .toBe('Ana {fecha} / 26/12/2026');
    expect(renderQuickReplyText('{nombre}{hora}', { name: '$&{hora}', now }))
      .toBe('$&{hora}09:05');
  });
});
