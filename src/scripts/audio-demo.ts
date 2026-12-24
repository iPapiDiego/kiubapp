import type { AudioHandle } from './audio-player';

/** Audio simulado para el modo demo del navegador: avanza sin sonar. */
export function createDemoAudio(seconds: number): AudioHandle {
  const duration = Math.max(1, seconds);
  let timer: ReturnType<typeof setInterval> | undefined;
  const pause = (): void => {
    clearInterval(timer);
    timer = undefined;
  };
  const handle: AudioHandle = {
    src: '',
    currentTime: 0,
    duration,
    playbackRate: 1,
    onended: null,
    onerror: null,
    pause,
    async play() {
      pause();
      timer = setInterval(() => {
        handle.currentTime = Math.min(duration, handle.currentTime + 0.1 * handle.playbackRate);
        if (handle.currentTime < duration) return;
        pause();
        (handle.onended as (() => void) | null)?.();
      }, 100);
    },
  };
  return handle;
}
