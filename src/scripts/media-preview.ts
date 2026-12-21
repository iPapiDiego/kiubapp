import type { Message } from '../types/wa';

const PALETTES = [
  ['#0f7b45', '#7bda9a', '#f6fbf3'],
  ['#44664d', '#99bea0', '#e5eae2'],
  ['#006033', '#25d366', '#c5eccc'],
  ['#8e3440', '#ffb2b7', '#f0f5ed'],
  ['#2c4e36', '#adc7b3', '#dae6d9'],
  ['#0f7b45', '#aeffc4', '#f6fbf3'],
];

function hashSeed(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** Miniatura SVG local determinista con degradado líquido (sin recursos remotos). */
export function demoPreview(message: Message): string {
  const seed = hashSeed(`${message.id}:${message.chat_jid}`);
  const palette = PALETTES[seed % PALETTES.length]!;
  const angle = 110 + (seed % 90);
  const cx = 120 + (seed % 140);
  const cy = 80 + ((seed >> 3) % 110);
  const r = 70 + (seed % 70);
  const r2 = 50 + ((seed >> 5) % 60);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 220" ` +
    `preserveAspectRatio="xMidYMid slice">` +
    `<defs><linearGradient id="g" gradientTransform="rotate(${angle} 0.5 0.5)">` +
    `<stop offset="0" stop-color="${palette[0]}"/>` +
    `<stop offset="0.55" stop-color="${palette[1]}"/>` +
    `<stop offset="1" stop-color="${palette[2]}"/></linearGradient>` +
    `<radialGradient id="s"><stop offset="0" stop-color="#ffffff" stop-opacity="0.65"/>` +
    `<stop offset="1" stop-color="#ffffff" stop-opacity="0"/></radialGradient></defs>` +
    `<rect width="320" height="220" fill="url(#g)"/>` +
    `<circle cx="${cx}" cy="${cy}" r="${r}" fill="url(#s)"/>` +
    `<circle cx="${320 - cx}" cy="${190 - (cy % 120)}" r="${r2}" ` +
    `fill="${palette[2]}" fill-opacity="0.32"/>` +
    `<path d="M0 170 C80 130 150 200 320 140 L320 220 L0 220 Z" ` +
    `fill="${palette[0]}" fill-opacity="0.35"/>` +
    `<path d="M0 190 C110 150 190 215 320 170 L320 220 L0 220 Z" ` +
    `fill="#000000" fill-opacity="0.12"/>` +
    `</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function previewFor(
  message: Message,
  loaded?: string | null,
  allowDemo = true,
): string | null {
  if (loaded) return loaded;
  if (!allowDemo) return null;
  if (message.kind === 'image' || message.kind === 'video' || message.kind === 'sticker') {
    return demoPreview(message);
  }
  return null;
}
