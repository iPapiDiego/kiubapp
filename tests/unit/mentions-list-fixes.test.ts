import { describe, expect, test } from 'bun:test';
import { compile } from 'svelte/compiler';
import { render } from 'svelte/server';
import { filterMentionMembers, mentionSecondary } from '../../src/scripts/mentions-compose';
import type { Participant } from '../../src/types/people';

Bun.plugin({
  name: 'svelte-ssr-mentions-list',
  setup(build) {
    build.onLoad({ filter: /MentionList\.svelte$/ }, async ({ path }) => {
      const source = await Bun.file(path).text();
      const compiled = compile(source, { filename: path, generate: 'server' });
      return { contents: compiled.js.code, loader: 'js' };
    });
  },
});

const MentionList = (await import('../../src/components/whatsapp/conversation/MentionList.svelte')).default;

const ana: Participant = {
  jid: '34611000001@s.whatsapp.net', name: 'Ana Torres', phone: '+34 611 00 00 01', role: 'admin',
};
const me: Participant = { jid: 'me@s.whatsapp.net', name: 'Tú', role: 'member', me: true };
const numeric: Participant = {
  jid: '34611000004@s.whatsapp.net', name: '+34 611 00 00 04', phone: '+34 611 00 00 04', role: 'member',
};
const longName = 'Marta del Carmen Fernández de la Fuente y Villaseñor';
const marta: Participant = {
  jid: '34611000005@s.whatsapp.net', name: longName, phone: '+34 611 00 00 05', role: 'member',
};

function renderList(items: Participant[]): string {
  return render(MentionList, {
    props: { id: 'lista-prueba', items, activeIndex: 0, onchoose: () => {} },
  }).body;
}

describe('sugerencias de menciones: propia persona y número repetido', () => {
  test('la propia persona (me) nunca aparece en las sugerencias', () => {
    expect(filterMentionMembers([me, ana], '').map((member) => member.jid)).toEqual([ana.jid]);
    expect(filterMentionMembers([me, ana], 'tú').map((member) => member.jid)).toEqual([]);
    expect(filterMentionMembers([me, ana], 'ana').map((member) => member.jid)).toEqual([ana.jid]);
    expect(filterMentionMembers([me, ana], 'me').map((member) => member.jid)).toEqual([]);
  });

  test('no repite el número debajo cuando el nombre ya es ese número', () => {
    expect(mentionSecondary(numeric)).toBe('');
    expect(mentionSecondary({ ...numeric, name: '34611000004' })).toBe('');
    expect(mentionSecondary({ jid: '900000000000001@lid', name: '900000000000001', role: 'member' })).toBe('');
    expect(mentionSecondary(ana)).toBe('+34 611 00 00 01');
    expect(mentionSecondary({ jid: '900000000000001@lid', name: '', role: 'member' })).toBe('900000000000001');
  });
});

describe('opción de mención con nombre largo', () => {
  test('ocupa hasta dos líneas, muestra el nombre completo en title y lo conserva accesible', () => {
    const html = renderList([marta]);
    expect(html).toContain(`title="${longName}"`);
    expect(html).toContain('line-clamp-2');
    expect(html).toMatch(new RegExp(`<div[^>]*role="option"[^>]*aria-label="[^"]*${longName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^"]*"`));
    expect(html).toMatch(new RegExp(`<span[^>]*class="[^"]*line-clamp-2[^"]*"[^>]*>${longName}</span>`));
    expect(html).not.toMatch(new RegExp(`<span[^>]*class="[^"]*truncate[^"]*"[^>]*>${longName}</span>`));
  });
});
