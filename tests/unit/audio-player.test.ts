import { describe, expect, test } from 'bun:test';
import { createAudioPlayer, type AudioHandle } from '../../src/scripts/audio-player';
import type { Message } from '../../src/types/wa';

const voice = (id: string): Message => ({
  id, chat_jid: '1@s.whatsapp.net', sender_jid: '1@s.whatsapp.net', sender_name: 'A', from_me: false,
  timestamp: 1, kind: 'voice', text: null, caption: null,
  media: { mime: 'audio/ogg', size: 1, duration_s: 10, file_name: '', has_thumb: false },
  quoted: null, reactions: [], status: null, edited: false, starred: false,
});

function setup(saved: string | null = null) {
  const elements: (AudioHandle & { running: boolean })[] = [];
  const frames = new Map<number, () => void>();
  const store = new Map<string, string>(saved ? [['audio-speed', saved]] : []);
  const state = { hidden: false, computed: 0, seq: 0 };
  const player = createAudioPlayer({
    open: async (message) => `asset://${message.id}`,
    create: (url) => {
      const element = {
        src: url, currentTime: 0, duration: 10, playbackRate: 1, running: false, onended: null, onerror: null,
        play: async () => { element.running = true; },
        pause: () => { element.running = false; },
      };
      elements.push(element);
      return element;
    },
    waveform: async () => { state.computed += 1; return [10, 20]; },
    frame: (run) => { frames.set(++state.seq, run); return state.seq; },
    cancelFrame: (id) => { frames.delete(id); },
    hidden: () => state.hidden,
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => { store.set(k, v); } },
  });
  return { player, elements, frames, store, state };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const end = (element: AudioHandle) => (element.onended as () => void)();

describe('reproductor de audio', () => {
  test('en pausa conserva la posición y no pide fotogramas', async () => {
    const { player, elements, frames } = setup();
    const message = voice('a');
    player.watch('a');
    player.toggle(message);
    await settle();
    expect(frames.size).toBe(1);
    elements[0]!.currentTime = 4;
    player.toggle(message);
    expect(player.snapshot(message)).toMatchObject({ playing: false, position: 4 });
    expect(frames.size).toBe(0);
  });

  test('sin fila visible o en segundo plano no hay fotogramas', async () => {
    const { player, frames, state } = setup();
    player.toggle(voice('a'));
    await settle();
    expect(frames.size).toBe(0);
    const unwatch = player.watch('a');
    expect(frames.size).toBe(1);
    state.hidden = true;
    player.visibilityChanged();
    expect(frames.size).toBe(0);
    state.hidden = false;
    player.visibilityChanged();
    unwatch();
    expect(frames.size).toBe(0);
  });

  test('al terminar vuelve al principio y sigue la nota pegada', async () => {
    const { player, elements } = setup();
    const list = [voice('a'), voice('b')];
    player.setQueue(() => list);
    player.toggle(list[0]!);
    await settle();
    end(elements[0]!);
    await settle();
    expect(player.snapshot(list[0]!).position).toBe(0);
    expect(player.snapshot(list[1]!).playing).toBe(true);
  });

  test('parar o cortar el encadenado impide la siguiente', async () => {
    const { player, elements } = setup();
    const list = [voice('a'), voice('b')];
    player.setQueue(() => list);
    player.setAutoNext(false);
    player.toggle(list[0]!);
    await settle();
    end(elements[0]!);
    await settle();
    expect(elements).toHaveLength(1);
    player.toggle(list[0]!);
    player.stop();
    await settle();
    expect(player.snapshot(list[0]!).playing).toBe(false);
    expect(elements).toHaveLength(1);
  });

  test('saltar antes de reproducir arranca desde ahí y la velocidad se recuerda', async () => {
    const { player, elements, store } = setup('1.5');
    const message = voice('a');
    player.seek(message, 6);
    player.toggle(message);
    await settle();
    expect(elements[0]).toMatchObject({ currentTime: 6, playbackRate: 1.5 });
    player.cycleSpeed();
    expect(store.get('audio-speed')).toBe('2');
    expect(elements[0]!.playbackRate).toBe(2);
  });

  test('sin forma de onda se calcula una sola vez y el reinicio la olvida', async () => {
    const { player, state } = setup();
    const message = voice('a');
    player.toggle(message);
    await settle();
    player.toggle(message);
    player.toggle(message);
    await settle();
    expect(state.computed).toBe(1);
    expect(player.snapshot(message).levels).toEqual([10, 20]);
    player.reset();
    expect(player.snapshot(message).levels).toBeUndefined();
  });
});
