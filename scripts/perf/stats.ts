/** Estadística sencilla para el informe JSON de rendimiento. */

export interface MetricSummary {
  unit: string;
  samples: number[];
  median: number;
  p95: number;
  min: number;
  max: number;
}

export function percentile(values: readonly number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * fraction));
  return sorted[index] ?? 0;
}

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2 : (sorted[middle] ?? 0);
}

function rounded(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Resumen con muestras, mediana y percentil 95 (rango más cercano). */
export function summarize(samples: readonly number[], unit: string): MetricSummary {
  return {
    unit,
    samples: samples.map(rounded),
    median: rounded(median(samples)),
    p95: rounded(percentile(samples, 0.95)),
    min: rounded(Math.min(...samples)),
    max: rounded(Math.max(...samples)),
  };
}
