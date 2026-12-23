import type { WaIncomingCall } from '../types/wa';

/** Tiempo máximo que suena una llamada en pantalla. */
export const RING_MS = 60_000;

type Timer = ReturnType<typeof setTimeout>;

/**
 * Estado del aviso global: una llamada a la vez, una sola vez por identificador,
 * y se cierra al terminar, al rechazar o a los 60 s.
 */
export function createIncomingCall(
  onChange: (call: WaIncomingCall | null) => void,
  schedule: (task: () => void, ms: number) => Timer = (task, ms) => setTimeout(task, ms),
  cancel: (timer: Timer) => void = (timer) => clearTimeout(timer),
) {
  let current: WaIncomingCall | null = null;
  let timer: Timer | null = null;
  const seen = new Set<string>();

  function close(): void {
    if (timer !== null) cancel(timer);
    timer = null;
    if (!current) return;
    current = null;
    onChange(null);
  }

  return {
    ring(call: WaIncomingCall): void {
      if (seen.has(call.call_id)) return;
      seen.add(call.call_id);
      close();
      current = call;
      timer = schedule(close, RING_MS);
      onChange(call);
    },
    end(callId: string): void {
      seen.add(callId);
      if (current?.call_id === callId) close();
    },
    close,
  };
}
