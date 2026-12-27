/** Controles de conversación: menú del chat, barra de deshacer, panel estrecho, stickers e iconos. */
import { afterEach, describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ICONS } from '../../src/lib/icons';
import {
  fakeScroller,
  frameEnvironment,
  loadRuntime,
  messageRow,
  resetMessageListTest,
  rowsWithHeights,
} from '../fixtures/message-list-harness';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const read = (path: string): string => readFileSync(join(ROOT, path), 'utf8');
const stops: (() => void)[] = [];

afterEach(() => {
  while (stops.length) stops.pop()!();
  resetMessageListTest();
});

function runCase(file: string): string {
  const result = Bun.spawnSync([process.execPath, 'test', file], {
    cwd: ROOT, stdout: 'pipe', stderr: 'pipe', timeout: 40_000,
  });
  if (result.exitCode === 0) return '';
  return (result.stderr.toString() + result.stdout.toString()).split('\n')
    .filter((line) => /^(\(fail\)|error|TypeError| *\d+ (pass|fail))/.test(line)).join('\n')
    || 'el proceso falló';
}

async function mountInset() {
  const env = frameEnvironment();
  const runtime = await loadRuntime();
  const state = rowsWithHeights([
    messageRow('m1'), messageRow('m2'), messageRow('m3'),
  ]);
  state.scroller = fakeScroller({ scrollHeight: 1000, clientHeight: 400, scrollTop: 0 });
  const inset = runtime.harness.box(0);
  const spacer = {} as unknown as HTMLDivElement;
  let scroll!: {
    initialised: boolean; atBottom: boolean; readonly scrollTop: number;
    onScroll: () => void; startEffects: () => void;
  };
  const stopRoot = runtime.harness.effectRoot(() => {
    scroll = runtime.scroll.createMessageListScroll({
      getChatJid: () => state.jid,
      getScroller: () => state.scroller,
      getRows: () => state.rows,
      getHeights: () => state.heights,
      getLayout: () => state.layout,
      loadingOlder: () => state.loadingOlder,
      hasMore: () => state.hasMore,
      olderPhase: () => state.olderPhase,
      onloadolder: () => {},
      onaround: (id: string) => state.onaround(id),
      textScale: () => state.textScale,
      getBottomInset: () => inset.value,
      getBottomSpacer: () => spacer,
    } as never);
    scroll.startEffects();
  });
  stops.push(stopRoot);
  runtime.harness.flushSync();
  env.runFrames();
  return { env, runtime, state, inset, spacer, scroll };
}

describe('fallo 1 · «Abrir al lado» con ChatMenuHost y ContextMenu reales', () => {
  test('cerrar el menú y después ejecutar la opción no lanza ni pierde el chat', () => {
    expect(runCase('./tests/fixtures/conversation-controls/chat-menu-beside.cases.ts')).toBe('');
  }, 50_000);
});

describe('fallo 3 · la barra de deshacer reserva su alto al final de la lista', () => {
  test('con el usuario abajo sigue abajo; leyendo más arriba no se mueve nada', async () => {
    const ctx = await mountInset();
    expect(ctx.scroll.initialised).toBe(true);
    expect(ctx.state.scroller!.scrollTop).toBe(1000);

    ctx.inset.value = 44;
    ctx.state.scroller!.scrollHeight = 1044;
    ctx.runtime.harness.flushSync();
    expect(ctx.state.scroller!.scrollTop).toBe(1044);

    ctx.state.scroller!.scrollTop = 500;
    ctx.scroll.onScroll();
    expect(ctx.scroll.atBottom).toBe(false);
    ctx.inset.value = 0;
    ctx.state.scroller!.scrollHeight = 1000;
    ctx.runtime.harness.flushSync();
    expect(ctx.state.scroller!.scrollTop).toBe(500);
    expect(ctx.scroll.scrollTop).toBe(500);
    expect(ctx.scroll.atBottom).toBe(false);
  });

  test('al desaparecer estando abajo conserva el fondo y acompaña el hueco mientras se encoge', async () => {
    const ctx = await mountInset();
    ctx.inset.value = 44;
    ctx.state.scroller!.scrollHeight = 1044;
    ctx.runtime.harness.flushSync();
    ctx.state.scroller!.scrollTop = 1044;
    ctx.scroll.onScroll();
    expect(ctx.scroll.atBottom).toBe(true);

    // Mientras el hueco se anima a 0, su observador mantiene el scroll pegado abajo.
    ctx.inset.value = 0;
    ctx.state.scroller!.scrollHeight = 1020;
    const spacerObserver = ctx.env.observers.find((obs) => obs.observed.includes(ctx.spacer));
    expect(spacerObserver).toBeDefined();
    spacerObserver!.trigger();
    expect(ctx.state.scroller!.scrollTop).toBe(1020);

    ctx.state.scroller!.scrollHeight = 1000;
    spacerObserver!.trigger();
    expect(ctx.state.scroller!.scrollTop).toBe(1000);
    expect(ctx.scroll.scrollTop).toBe(1000);
    expect(ctx.scroll.atBottom).toBe(true);
  });
});

describe('fallo 6 · panel estrecho y texto de ejemplo del cuadro', () => {
  test('la cabecera mide el panel y pasa llamadas a «Más»', () => {
    expect(runCase('./tests/fixtures/conversation-controls/narrow-panel.cases.ts')).toBe('');
  }, 50_000);

  test('el compositor se compacta por contenedor y el ejemplo no se parte', () => {
    const pane = read('src/components/whatsapp/conversation/ConversationPane.svelte');
    expect(pane).toContain('ResizeObserver(measure)');
    expect(pane).toContain('getBoundingClientRect().width');
    expect(pane).toContain('@container');
    expect(pane).toContain('aria-label="Más"');
    expect(pane).toContain('label="Más opciones"');
    expect(pane).toContain("label: 'Videollamada'");
    expect(pane).toContain("label: 'Llamada de voz'");
    const composer = read('src/components/whatsapp/conversation/Composer.svelte');
    expect(composer).toContain('placeholder:whitespace-nowrap');
    expect(composer).toContain('@max-[480px]:gap-gutter-xs @max-[480px]:px-gutter-sm');
    expect(composer).toContain('@max-[480px]:h-8 @max-[480px]:w-8');
  });
});

describe('fallo 7 · StickerPanel no muestra el vacío si hubo error', () => {
  test('el mensaje de vacío solo aparece sin error', () => {
    const source = read('src/components/whatsapp/conversation/StickerPanel.svelte');
    expect(source).toContain('list.length === 0 && !error');
    expect(source).not.toContain('{:else if list.length === 0}');
  });
});

describe('fallo 8 · icono propio de sticker', () => {
  test('existe, tiene esquina doblada y cara, y el compositor lo usa en vez de mood', () => {
    expect(ICONS.sticker).toBeDefined();
    expect(ICONS.sticker).toContain('<svg');
    expect(ICONS.sticker).toContain('stroke="currentColor"');
    expect(ICONS.sticker).toContain('stroke-width="2"');
    expect((ICONS.sticker.match(/<path/g) ?? []).length).toBeGreaterThanOrEqual(3);
    expect((ICONS.sticker.match(/<circle/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(ICONS.sticker).not.toBe(ICONS.mood);
    expect(ICONS.sticker).not.toBe(ICONS.sentiment_satisfied);
    const composer = read('src/components/whatsapp/conversation/Composer.svelte');
    expect(composer).toContain('<Icon name="sentiment_satisfied"');
    const start = composer.indexOf('bind:this={stickerButton}');
    const stickerButton = composer.slice(start, composer.indexOf('</button>', start));
    expect(stickerButton).toContain('<Icon name="sticker"');
    expect(stickerButton).not.toContain('name="mood"');
  });
});

describe('fallo 9 · encuesta con check_box en el menú y en la tarjeta', () => {
  test('ComposerMenu y PollCard dejan de usar data_object', () => {
    const menu = read('src/components/whatsapp/conversation/ComposerMenu.svelte');
    expect(menu).toContain("poll: 'check_box'");
    expect(menu).not.toContain('data_object');
    const card = read('src/components/whatsapp/conversation/PollCard.svelte');
    expect(card).toContain('<Icon name="check_box"');
    expect(card).not.toContain('data_object');
  });
});
