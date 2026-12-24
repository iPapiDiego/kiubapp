/** Cálculos puros de la prueba de rendimiento. */

export interface FrameSample {
  /** Tiempo entre este fotograma y el anterior. */
  total: number;
  /** Tiempo de JS, estilo y disposición dentro del fotograma. */
  js: number;
}

export interface FrameStats {
  frames: number;
  medianMs: number;
  p95Ms: number;
  lost: number;
  jsMs: number;
  paintMs: number;
}

export function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * fraction))] ?? 0;
}

export function summarize(samples: readonly FrameSample[], refreshMs: number): FrameStats {
  const totals = samples.map((sample) => sample.total);
  const js = percentile(samples.map((sample) => sample.js), 0.5);
  const medianMs = percentile(totals, 0.5);
  return {
    frames: samples.length,
    medianMs,
    p95Ms: percentile(totals, 0.95),
    lost: totals.reduce((sum, total) => sum + Math.max(0, Math.round(total / refreshMs) - 1), 0),
    jsMs: js,
    paintMs: Math.max(0, medianMs - js),
  };
}

export function formatStats(label: string, stats: FrameStats): string {
  const ms = (value: number): string => value.toFixed(1);
  return `  ${label}: mediana ${ms(stats.medianMs)} ms · p95 ${ms(stats.p95Ms)} ms · perdidos ${stats.lost}/${stats.frames + stats.lost} · JS ${ms(stats.jsMs)} · pintado y espera ${ms(stats.paintMs)}`;
}
