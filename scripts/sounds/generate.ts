// SPDX-License-Identifier: GPL-3.0-only
// Sonidos propios de la app, sintetizados desde cero: `bun scripts/sounds/generate.ts`.
// No copian ni imitan ningún sonido de terceros. El resultado es reproducible byte a byte.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const RATE = 44_100;
const PEAK = 0.5; // -6 dBFS
const ATTACK = 0.008;
const RELEASE = 0.03;

interface Note {
  at: number;
  freq: number;
  length: number;
  /** Segundos en caer a 1/e. */
  decay: number;
  gain?: number;
  /** Parciales como [múltiplo de la frecuencia, nivel]. */
  partials: [number, number][];
}

const soft: [number, number][] = [[1, 1], [2, 0.22], [3, 0.06]];
const wood: [number, number][] = [[1, 1], [3.9, 0.18], [9.2, 0.03]];
const glass: [number, number][] = [[1, 1], [2.76, 0.28], [5.4, 0.08]];
const warm: [number, number][] = [[1, 1], [2, 0.3], [4, 0.05]];

const phrase = (at: number): Note[] => [523.25, 659.25, 783.99, 659.25, 880].map((freq, i) => ({
  at: at + i * 0.13, freq, length: 0.34, decay: 0.16, partials: warm,
}));

export const SOUNDS: Record<string, { seconds: number; notes: Note[] }> = {
  mensaje: {
    seconds: 0.55,
    notes: [
      { at: 0, freq: 698.46, length: 0.3, decay: 0.09, partials: soft },
      { at: 0.11, freq: 1046.5, length: 0.44, decay: 0.12, gain: 0.85, partials: soft },
    ],
  },
  marimba: {
    seconds: 0.7,
    notes: [987.77, 739.99, 587.33].map((freq, i) => ({
      at: i * 0.1, freq, length: 0.45, decay: 0.11, partials: wood,
    })),
  },
  cristal: {
    seconds: 0.9,
    notes: [{ at: 0, freq: 1174.66, length: 0.9, decay: 0.22, partials: glass }],
  },
  // Dos frases y un silencio: se puede repetir sin salto.
  llamada: { seconds: 3, notes: [...phrase(0), ...phrase(0.95)] },
};

const ramp = (x: number): number => 0.5 - 0.5 * Math.cos(Math.PI * Math.max(0, Math.min(1, x)));

export function render(name: string): Int16Array {
  const { seconds, notes } = SOUNDS[name]!;
  const mix = new Float64Array(Math.round(seconds * RATE));
  for (const note of notes) {
    const start = Math.round(note.at * RATE);
    const samples = Math.min(Math.round(note.length * RATE), mix.length - start);
    for (let i = 0; i < samples; i++) {
      const t = i / RATE;
      const envelope = ramp(t / ATTACK) * ramp((samples - 1 - i) / (RELEASE * RATE)) * Math.exp(-t / note.decay);
      let value = 0;
      for (const [multiple, level] of note.partials) value += level * Math.sin(2 * Math.PI * note.freq * multiple * t);
      mix[start + i]! += value * envelope * (note.gain ?? 1);
    }
  }
  const top = mix.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
  return Int16Array.from(mix, (v) => Math.round((v / top) * PEAK * 32767));
}

export function wav(samples: Int16Array): Uint8Array {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at: number, value: string) => [...value].forEach((c, i) => out.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); out.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, RATE, true); out.setUint32(28, RATE * 2, true); out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  text(36, 'data'); out.setUint32(40, samples.length * 2, true);
  samples.forEach((v, i) => out.setInt16(44 + i * 2, v, true));
  return new Uint8Array(out.buffer);
}

if (import.meta.main) {
  const target = join(import.meta.dir, '../../src-tauri/resources/sounds');
  mkdirSync(target, { recursive: true });
  for (const name of Object.keys(SOUNDS)) writeFileSync(join(target, `${name}.wav`), wav(render(name)));
}
