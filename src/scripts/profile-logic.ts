import type { WaProfile } from '../types/wa';

export type ProfileField = 'name' | 'about';

/** Valida el nombre visible según el contrato (1–25 caracteres). */
export function profileNameError(value: string): string {
  const length = Array.from(value).length;
  if (value.trim().length === 0 || length < 1 || length > 25) {
    return 'El nombre debe tener entre 1 y 25 caracteres.';
  }
  return '';
}

/** Valida la información personal según el contrato (0–139 caracteres). */
export function profileAboutError(value: string): string {
  if (Array.from(value).length > 139) {
    return 'La información no puede superar los 139 caracteres.';
  }
  return '';
}

export function profileChanged(profile: WaProfile, draftName: string, draftAbout: string): boolean {
  return draftName !== profile.name || draftAbout !== profile.about;
}

export function profileDraft(profile: WaProfile): { name: string; about: string } {
  return { name: profile.name, about: profile.about };
}

/** Genera un QR SVG local determinista para el modo demo (sin recursos remotos). */
export function demoQrDataUrl(seed: number): string {
  const size = 25;
  let state = (seed * 2654435761) >>> 0;
  const random = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const finder = (row: number, col: number): boolean => {
    const zones: [number, number][] = [
      [0, 0],
      [0, size - 7],
      [size - 7, 0],
    ];
    for (const [top, left] of zones) {
      const localRow = row - top;
      const localCol = col - left;
      if (localRow < 0 || localRow > 6 || localCol < 0 || localCol > 6) continue;
      const border = localRow === 0 || localRow === 6 || localCol === 0 || localCol === 6;
      const center = localRow >= 2 && localRow <= 4 && localCol >= 2 && localCol <= 4;
      if (border || center) return true;
      return false;
    }
    return false;
  };
  let cells = '';
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const inFinderZone =
        (row < 8 && col < 8) || (row < 8 && col >= size - 8) || (row >= size - 8 && col < 8);
      const dark = inFinderZone ? finder(row, col) : random() > 0.52;
      if (dark) cells += `<rect x="${col}" y="${row}" width="1" height="1"/>`;
    }
  }
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">` +
    `<rect width="${size}" height="${size}" fill="#ffffff"/><g fill="#0f1510">${cells}</g></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}
