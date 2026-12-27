import { isTauriRuntime } from '../lib/platform';
import { waAudioWaveform, waMediaOpen } from '../lib/tauri/wa';
import type { Message } from '../types/wa';
import { boundedSet, nextVoice, playbackDuration } from './audio-wave';
import { audioCoordinator, openMediaSource, PLAYBACK_SPEEDS, nextSpeed } from './conversation-media';
import { createDemoAudio } from './audio-demo';

/** Parte de `HTMLAudioElement` que usa el reproductor. */
export interface AudioHandle {
  src: string;
  currentTime: number;
  readonly duration: number;
  playbackRate: number;
  play(): Promise<void>;
  pause(): void;
  onended: unknown;
  onerror: unknown;
}

export interface AudioSnapshot {
  playing: boolean;
  loading: boolean;
  error: boolean;
  position: number;
  duration: number;
  speed: number;
  levels: number[] | undefined;
}

export interface AudioPlayerDeps {
  open(message: Message): Promise<string>;
  create(url: string, message: Message): AudioHandle;
  waveform(message: Message): Promise<number[] | null>;
  frame(run: () => void): number;
  cancelFrame(id: number): void;
  hidden(): boolean;
  storage: Pick<Storage, 'getItem' | 'setItem'> | null;
}

const SPEED_KEY = 'audio-speed';
const MAX_REMEMBERED = 300;
const COORDINATOR_KEY = 'audio-player';

/** Un solo reproductor para toda la conversación: sobrevive al reciclado de filas. */
export function createAudioPlayer(deps: AudioPlayerDeps) {
  const positions = new Map<string, number>();
  const durations = new Map<string, number>();
  const levels = new Map<string, number[]>();
  const listeners = new Map<string, Set<() => void>>();
  const visible = new Map<string, number>();
  const computing = new Set<string>();
  let current: { message: Message; element: AudioHandle | null } | null = null;
  let playing = false;
  let loading = false;
  let failed: string | null = null;
  let generation = 0;
  let frame: number | null = null;
  let queue: () => readonly Message[] = () => [];
  const queues = new Map<string, () => readonly Message[]>();
  const queueFor = (jid: string): () => readonly Message[] => queues.get(jid) ?? queue;
  let autoNext = true;
  const stored = Number(deps.storage?.getItem(SPEED_KEY));
  let speed: number = (PLAYBACK_SPEEDS as readonly number[]).includes(stored) ? stored : 1;

  const notify = (id: string | undefined): void => {
    if (id) listeners.get(id)?.forEach((listener) => listener());
  };
  const declared = (message: Message): number => message.media?.duration_s ?? 0;

  function snapshot(message: Message): AudioSnapshot {
    const active = current?.message.id === message.id;
    if (message.media?.waveform?.length) boundedSet(levels, message.id, message.media.waveform, MAX_REMEMBERED);
    return {
      playing: active && playing,
      loading: active && loading,
      error: failed === message.id,
      position: positions.get(message.id) ?? 0,
      duration: durations.get(message.id) ?? Math.max(1, declared(message)),
      speed,
      levels: levels.get(message.id),
    };
  }

  /** Lee el avance real del elemento. */
  function sample(): void {
    if (!current?.element) return;
    const { message, element } = current;
    const duration = playbackDuration(declared(message), element.duration);
    boundedSet(durations, message.id, duration, MAX_REMEMBERED);
    boundedSet(positions, message.id, Math.min(duration, element.currentTime), MAX_REMEMBERED);
    notify(message.id);
  }

  /** Solo hay fotogramas mientras suena, la app se ve y la fila está en pantalla. */
  function sync(): void {
    const wanted = playing && !deps.hidden() && !!current && (visible.get(current.message.id) ?? 0) > 0;
    if (!wanted) {
      if (frame !== null) deps.cancelFrame(frame);
      frame = null;
    } else if (frame === null) {
      const tick = (): void => {
        sample();
        frame = playing ? deps.frame(tick) : null;
      };
      frame = deps.frame(tick);
    }
  }

  function setPlaying(value: boolean): void {
    playing = value;
    sync();
    notify(current?.message.id);
  }

  function release(): void {
    const element = current?.element;
    if (!element) return;
    element.onended = null;
    element.onerror = null;
    element.pause();
    element.src = '';
    current!.element = null;
  }

  function pause(): void {
    generation += 1;
    loading = false;
    if (current?.element) {
      // También corta un `play()` que todavía no había resuelto.
      current.element.pause();
      if (playing) sample();
    }
    setPlaying(false);
  }

  /** Para y suelta el audio (cambio de chat, grabación, llamada). */
  function stop(): void {
    pause();
    release();
    const id = current?.message.id;
    current = null;
    notify(id);
  }

  /** Cambiar de chat solo corta el audio si pertenecía a ese chat. */
  function stopForChat(chatJid: string): void {
    if (!current || current.message.chat_jid !== chatJid) return;
    stop();
  }

  function fail(id: string): void {
    failed = id;
    release();
    setPlaying(false);
  }

  function ended(message: Message): void {
    positions.delete(message.id);
    release();
    setPlaying(false);
    const next = autoNext ? nextVoice(queueFor(message.chat_jid)(), message) : null;
    if (next) {
      positions.delete(next.id);
      void play(next);
    }
  }

  function computeLevels(message: Message): void {
    const id = message.id;
    // El sonido de un sticker no dibuja onda: su descarga guardada es la imagen.
    if (message.kind === 'sticker' || message.media?.waveform?.length || levels.has(id) || computing.has(id)) return;
    computing.add(id);
    void deps.waveform(message)
      .then((values) => {
        if (values?.length) boundedSet(levels, id, values, MAX_REMEMBERED);
        notify(id);
      })
      .catch(() => {})
      .finally(() => computing.delete(id));
  }

  async function play(message: Message): Promise<void> {
    if (current && current.message.id !== message.id) stop();
    const token = ++generation;
    current ??= { message, element: null };
    current.message = message;
    failed = null;
    audioCoordinator.register(COORDINATOR_KEY, pause);
    audioCoordinator.activate(COORDINATOR_KEY);
    try {
      if (!current.element) {
        loading = true;
        notify(message.id);
        const url = await deps.open(message);
        if (token !== generation) return;
        const element = deps.create(url, message);
        element.onended = () => ended(message);
        element.onerror = () => fail(message.id);
        const from = positions.get(message.id) ?? 0;
        if (from > 0) element.currentTime = from;
        current.element = element;
      }
      current.element.playbackRate = message.kind === 'sticker' ? 1 : speed;
      await current.element.play();
      if (token !== generation) return;
      loading = false;
      setPlaying(true);
      computeLevels(message);
    } catch {
      if (token !== generation) return;
      loading = false;
      fail(message.id);
    }
  }

  function toggle(message: Message): void {
    const active = current?.message.id === message.id;
    if (active && (playing || loading)) pause();
    else void play(message);
  }

  function seek(message: Message, seconds: number): void {
    const duration = snapshot(message).duration;
    const target = Math.max(0, Math.min(duration, seconds));
    boundedSet(positions, message.id, target, MAX_REMEMBERED);
    if (current?.message.id === message.id && current.element) current.element.currentTime = target;
    notify(message.id);
  }

  function cycleSpeed(): void {
    speed = nextSpeed(speed);
    try {
      deps.storage?.setItem(SPEED_KEY, String(speed));
    } catch {
      // Sin almacenamiento la velocidad solo dura esta sesión.
    }
    if (current?.element) current.element.playbackRate = speed;
    listeners.forEach((set) => set.forEach((listener) => listener()));
  }

  function subscribe(id: string, listener: () => void): () => void {
    const set = listeners.get(id) ?? new Set();
    listeners.set(id, set.add(listener));
    return () => {
      set.delete(listener);
      if (set.size === 0) listeners.delete(id);
    };
  }

  /** La fila avisa al entrar o salir de pantalla; devuelve cómo deshacerlo. */
  function watch(id: string): () => void {
    visible.set(id, (visible.get(id) ?? 0) + 1);
    if (current?.message.id === id) sample();
    sync();
    return () => {
      const left = (visible.get(id) ?? 1) - 1;
      if (left > 0) visible.set(id, left);
      else visible.delete(id);
      sync();
    };
  }

  /** Bloqueo o borrado de caché: no queda nada del audio en memoria. */
  function reset(): void {
    stop();
    positions.clear();
    durations.clear();
    levels.clear();
    failed = null;
  }

  return {
    snapshot, toggle, seek, cycleSpeed, subscribe, watch, pause, stop, stopForChat, reset,
    /** La app pasó a segundo plano o volvió. */
    visibilityChanged(): void {
      if (!deps.hidden()) sample();
      sync();
    },
    setQueue(next: () => readonly Message[]): void { queue = next; },
    /** Cola de la conversación de un panel; devuelve cómo darla de baja. */
    setQueueFor(jid: string, next: () => readonly Message[]): () => void {
      queues.set(jid, next);
      return () => {
        if (queues.get(jid) === next) queues.delete(jid);
      };
    },
    setAutoNext(value: boolean): void { autoNext = value; },
  };
}

export type AudioPlayer = ReturnType<typeof createAudioPlayer>;

const native = isTauriRuntime();

export const audioPlayer: AudioPlayer = createAudioPlayer({
  open: async (message) => (await (native && message.kind === 'sticker'
    ? waMediaOpen(message.chat_jid, message.id, true)
    : openMediaSource(native, message))).url,
  create: (url, message) => (native ? new Audio(url) : createDemoAudio(message.media?.duration_s ?? 0)),
  waveform: (message) => (native ? waAudioWaveform(message.chat_jid, message.id) : Promise.resolve(null)),
  frame: (run) => requestAnimationFrame(run),
  cancelFrame: (id) => cancelAnimationFrame(id),
  hidden: () => typeof document !== 'undefined' && document.hidden,
  storage: typeof localStorage === 'undefined' ? null : localStorage,
});

if (typeof window !== 'undefined') {
  document.addEventListener?.('visibilitychange', () => audioPlayer.visibilityChanged());
  window.addEventListener('wa-media-cache-cleared', () => audioPlayer.reset());
  window.addEventListener('shell-lock-changed', (event) => {
    if ((event as CustomEvent<{ locked?: boolean }>).detail?.locked !== false) audioPlayer.reset();
  });
}
