import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
  buildSearchIndex,
  paletteSubtitle,
  paletteTypeLabel,
  searchCommands,
  type PaletteChatCandidate,
} from '../../src/scripts/command-search';
import { exportNoticeBottom, exportNoticeCenter } from '../../src/scripts/export-print-notice';
import type { PaletteCommand } from '../../src/scripts/command-registry';
import type { Chat } from '../../src/types/wa';

const read = (path: string): string =>
  readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

/** CSS sin comentarios, para comprobar reglas reales. */
function css(path: string): string {
  return read(path).replace(/\/\*[\s\S]*?\*\//g, '');
}

function chat(name: string, overrides: Partial<Chat> = {}): Chat {
  return {
    jid: `${name}@s.whatsapp.net`,
    name,
    kind: 'direct',
    last: { preview: 'Hola', from_me: false, timestamp: 1_700_000_000, status: 'read' },
    unread: 0,
    pinned: false,
    archived: false,
    muted: false,
    favorite: false,
    ...overrides,
  };
}

describe('paleta: tipo real a la derecha y sin repetirlo debajo', () => {
  const commands: PaletteCommand[] = [
    { id: 'section:chats', title: 'Chats', subtitle: 'Sección', group: 'section', run: () => {} },
    { id: 'setting:look', title: 'Apariencia', subtitle: 'Apariencia', group: 'setting', run: () => {} },
  ];
  const candidates: PaletteChatCandidate[] = [
    { chat: chat('Sofía', { name: 'Sofía Martínez' }), group: 'chats' },
    { chat: chat('Familia', { name: 'Familia', kind: 'group' }), group: 'chats' },
    { chat: chat('Vecinos', { name: 'Vecinos', kind: 'group', is_community: true }), group: 'communities' },
    { chat: chat('Noticias', { name: 'Noticias', kind: 'channel' }), group: 'channels' },
    { chat: chat('Ana', { name: 'Ana Contacto', contact_only: true }), group: 'contacts' },
    { chat: chat('Viejo', { name: 'Viejo Amigo', archived: true }), group: 'archived' },
    { chat: chat('Viejo grupo', { name: 'Viejo Grupo', kind: 'group', archived: true }), group: 'archived' },
  ];
  const index = buildSearchIndex(commands, candidates);
  const resultFor = (query: string, title: string) => {
    const found = searchCommands(index, query).find((item) => item.title === title);
    if (!found) throw new Error(`No se encontró ${title}`);
    return found;
  };

  test('cada resultado de chat lleva el tipo real en la etiqueta derecha', () => {
    expect(paletteTypeLabel(resultFor('sofia', 'Sofía Martínez'))).toBe('Chat');
    expect(paletteTypeLabel(resultFor('familia', 'Familia'))).toBe('Grupo');
    expect(paletteTypeLabel(resultFor('vecinos', 'Vecinos'))).toBe('Comunidad');
    expect(paletteTypeLabel(resultFor('noticias', 'Noticias'))).toBe('Canal');
    expect(paletteTypeLabel(resultFor('ana contacto', 'Ana Contacto'))).toBe('Contacto');
    expect(paletteTypeLabel(resultFor('viejo amigo', 'Viejo Amigo'))).toBe('Chat');
    expect(paletteTypeLabel(resultFor('viejo grupo', 'Viejo Grupo'))).toBe('Grupo');
  });

  test('el subtítulo no repite la etiqueta de la derecha, pero conserva Archivado', () => {
    expect(paletteSubtitle(resultFor('sofia', 'Sofía Martínez'))).toBe('');
    expect(paletteSubtitle(resultFor('vecinos', 'Vecinos'))).toBe('');
    expect(paletteSubtitle(resultFor('noticias', 'Noticias'))).toBe('');
    expect(paletteSubtitle(resultFor('ana contacto', 'Ana Contacto'))).toBe('');
    expect(paletteSubtitle(resultFor('viejo amigo', 'Viejo Amigo'))).toBe('Archivado');
    expect(paletteSubtitle(resultFor('viejo grupo', 'Viejo Grupo'))).toBe('Archivado · Grupo');
  });

  test('las secciones, ajustes y acciones conservan su etiqueta', () => {
    const section = searchCommands(index, 'chats').find((item) => item.kind === 'section');
    expect(section).toBeDefined();
    expect(paletteTypeLabel(section!)).toBe('Sección');
    expect(paletteSubtitle(section!)).toBe('');
    const setting = searchCommands(index, 'apariencia').find((item) => item.kind === 'setting');
    expect(setting).toBeDefined();
    expect(paletteTypeLabel(setting!)).toBe('Ajuste');
    expect(paletteSubtitle(setting!)).toBe('Apariencia');
  });
});

describe('aviso de exportar encima de la barra de selección', () => {
  test('calcula el hueco inferior a partir del borde superior de la barra', () => {
    expect(exportNoticeBottom(500, 600)).toBe(108);
    expect(exportNoticeBottom(460, 600)).toBe(148);
    expect(exportNoticeBottom(640, 600)).toBe(16);
  });

  test('centra el aviso sobre la barra sin salirse de la ventana', () => {
    expect(exportNoticeCenter(621, 900, 448)).toBe(621);
    expect(exportNoticeCenter(null, 900, 448)).toBe(450);
    expect(exportNoticeCenter(120, 900, 448)).toBe(240);
    expect(exportNoticeCenter(880, 900, 448)).toBe(660);
  });

  test('ExportPrintZone mide la barra visible y aplica el hueco', () => {
    const source = read('src/components/whatsapp/export/ExportPrintZone.svelte');
    expect(source).toContain('.selection-bar');
    expect(source).toContain('exportNoticeBottom');
    expect(source).toContain('exportNoticeCenter');
    expect(source).toContain('export-screen-notice');
  });
});

describe('visor con zoom: la foto se recorta en su marco', () => {
  test('el marco de la foto recorta el escenario y conserva pie, botones y × fuera', () => {
    const viewer = read('src/components/whatsapp/conversation/MediaViewer.svelte');
    expect(viewer).toMatch(/<div class="relative block overflow-hidden[^"]*" style=\{frameStyle\}>/);
    expect(viewer).toContain('style={frameStyle}');
    expect(viewer).toContain('style={stageStyle}');
  });
});

describe('almacenamiento: fondo opaco y tarjeta centrada en temas transparentes', () => {
  test('la pantalla de almacenamiento pinta fondo opaco y muestra el prisma aunque sea tema desktop', () => {
    const source = read('src/components/whatsapp/StorageGateCard.svelte');
    expect(source).toMatch(/#storage-gate\s*\{[^}]*background-color\s*:/);
    expect(source).toMatch(/#storage-gate\s+\.prism-backdrop\s*\{[^}]*display\s*:\s*block/);
    expect(source).toMatch(/#storage-gate\s+\.prism-backdrop\s*\{[^}]*opacity\s*:\s*1/);
    expect(source).toContain('var(--window-fallback');
  });
});

describe('modo presentación: franja superior y texto tapado con CSS', () => {
  const cssText = css('src/styles/presentation.css');
  const indicator = read('src/components/whatsapp/presentation/PresentationIndicator.svelte');

  test('la franja superior tiene 32 px y empuja el contenido solo mientras está activo', () => {
    expect(cssText).toMatch(/html\[data-presentation='on'\]\s+body\s*\{[^}]*padding-top\s*:/);
    expect(cssText).toMatch(/\.presentation-strip\s*\{[^}]*height\s*:\s*32px/);
    expect(cssText).toMatch(/\.presentation-strip\s*\{[^}]*position\s*:\s*absolute/);
    expect(cssText).toMatch(/html\[data-presentation='on'\]\s+\.viewer-overlay\s*\{[^}]*top\s*:\s*32px/);
    expect(indicator).toContain('presentation-strip');
    expect(indicator).toContain('pointer-events-auto');
    expect(cssText).toMatch(/\.presentation-shell\s*\{[^}]*pointer-events\s*:\s*none/);
    expect(cssText).toMatch(/\.presentation-strip\s*\{[^}]*pointer-events\s*:\s*none/);
    expect(indicator).toContain('role="region"');
    expect(indicator).toContain('aria-label="Apagar modo presentación"');
  });

  test('la franja se pinta solo con text-decoration sobre [data-private], sin capa ni marcas', () => {
    expect(cssText).toContain('text-decoration-line: line-through');
    expect(cssText).toContain('text-decoration-color: var(--presentation-mark-color)');
    expect(cssText).toMatch(/text-decoration-thickness:\s*0\.6em/);
    expect(cssText).toContain('text-decoration-skip-ink: none');
    expect(cssText).not.toContain('.presentation-marks');
    expect(cssText).not.toContain('.presentation-mark');
    expect(indicator).not.toContain('presentation-mark');
    // Una sola regla aplica la decoración (biblioteca removible).
    const decorated = cssText.match(/text-decoration-line\s*:/g) ?? [];
    expect(decorated).toHaveLength(1);
    // Por tema, cada uno con su color.
    for (const theme of ['light', 'dark', 'grafito-oscuro', 'oled', 'cristal-oscuro', 'cristal-puro', 'macos']) {
      expect(cssText).toMatch(new RegExp(`html\\[data-theme='${theme}'\\]\\s*\\{[^}]*--presentation-mark-color`));
    }
    // Excluye avatares/contadores y cubre inline-flex/inline-block sin duplicar hojas dentro de ellos.
    expect(cssText).toContain('[data-avatar]');
    expect(cssText).toMatch(/class~='inline-flex'/);
    expect(cssText).toMatch(/class~='inline-block'/);
    expect(cssText).toMatch(/\[class~='rounded-full'\]:is\(/);
  });

  test('sin medidas de texto ni observador del cuerpo en el indicador o la franja', () => {
    const measured = /createRange|\bRange\b|getClientRects|getBoundingClientRect|elementFromPoint|getComputedStyle|TreeWalker|requestAnimationFrame|marksOverlay/;
    expect(indicator).not.toMatch(measured);
    expect(cssText).not.toMatch(measured);
    expect(indicator).not.toMatch(/\.observe\(\s*(?:document\.)?body\b/);
    expect(indicator).not.toMatch(/characterData\s*:\s*true|childList\s*:\s*true/);
    // El único MutationObserver del indicador es el de <dialog open>.
    expect(indicator).toContain('MutationObserver');
    expect(indicator).toContain("attributeFilter: ['open']");
    expect(indicator).toContain('document.documentElement');
    expect(indicator).toMatch(/attributeName === 'open'[\s\S]*isDialog/);
    // La franja es CSS puro: sin animaciones ni propiedades caras nuevas.
    const franja = cssText.slice(cssText.indexOf('@media screen'));
    expect(franja).not.toMatch(/animation|transition|backdrop-filter|filter\s*:|blur\(/);
  });
});
