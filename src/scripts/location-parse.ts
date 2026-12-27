/**
 * Interpreta en el equipo un enlace de mapas o unas coordenadas pegadas.
 * No usa la red ni resuelve enlaces cortos: solo lee el texto recibido.
 */
export type LocationFailure = 'short_link' | 'out_of_range' | 'not_found';

export type LocationParseResult =
  | { ok: true; latitude: number; longitude: number; name?: string }
  | { ok: false; reason: LocationFailure };

const MAX_INPUT_CHARS = 2048;
const MAX_NAME_CHARS = 100;
const NUMBER = String.raw`[+-]?(?:\d+(?:\.\d+)?|\.\d+)`;
const COORDINATE = new RegExp(`^${NUMBER}$`);
const PAIR = new RegExp(`^\\s*(${NUMBER})\\s*(?:,|\\s)\\s*(${NUMBER})\\s*$`);
const PIN = new RegExp(`!3d(${NUMBER})!4d(${NUMBER})`);
const AT = new RegExp(`@(${NUMBER}),(${NUMBER})`);

const GOOGLE_HOSTS = new Set(['www.google.com', 'google.com', 'maps.google.com']);
const APPLE_HOSTS = new Set(['maps.apple.com']);
const OSM_HOSTS = new Set(['www.openstreetmap.org', 'openstreetmap.org']);
const SHORT_HOSTS = new Set([
  'maps.app.goo.gl', 'goo.gl', 'g.co', 'maps.g.cn', 'apple.co', 'bit.ly',
]);

type Pair = { latitude: number; longitude: number };

function parseNumber(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const value = raw.trim();
  if (!COORDINATE.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function parsePair(raw: string | null | undefined): Pair | null {
  if (!raw) return null;
  const match = PAIR.exec(raw);
  if (!match) return null;
  const latitude = parseNumber(match[1]);
  const longitude = parseNumber(match[2]);
  if (latitude === null || longitude === null) return null;
  return { latitude, longitude };
}

function clipName(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    // Un nombre mal codificado se conserva tal cual, siempre como texto.
  }
  const clean = decoded.replace(/\+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return undefined;
  const chars = Array.from(clean);
  return chars.length > MAX_NAME_CHARS ? chars.slice(0, MAX_NAME_CHARS).join('') : clean;
}

function finish(pair: Pair, name?: string): LocationParseResult {
  const { latitude, longitude } = pair;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
    return { ok: false, reason: 'not_found' };
  }
  if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    return { ok: false, reason: 'out_of_range' };
  }
  const cleanName = name?.trim();
  return cleanName
    ? { ok: true, latitude, longitude, name: cleanName }
    : { ok: true, latitude, longitude };
}

function parseQueryPair(value: string | null): Pair | null {
  if (!value) return null;
  const text = value.trim().replace(/^loc:/i, '').trim();
  return parsePair(text);
}

function googlePair(url: URL, decoded: string): { pair: Pair; name?: string } | null {
  const pin = PIN.exec(decoded);
  if (pin) {
    const latitude = parseNumber(pin[1]);
    const longitude = parseNumber(pin[2]);
    if (latitude !== null && longitude !== null) {
      const place = /\/maps\/place\/([^/]+)/.exec(url.pathname);
      return { pair: { latitude, longitude }, name: clipName(place?.[1]) };
    }
  }
  for (const key of ['q', 'query', 'll', 'center']) {
    const pair = parseQueryPair(url.searchParams.get(key));
    if (pair) return { pair, name: clipName(url.searchParams.get('name')) };
  }
  const atMatch = AT.exec(decoded);
  if (atMatch) {
    const latitude = parseNumber(atMatch[1]);
    const longitude = parseNumber(atMatch[2]);
    if (latitude !== null && longitude !== null) {
      const place = /\/maps\/place\/([^/]+)/.exec(url.pathname);
      return { pair: { latitude, longitude }, name: clipName(place?.[1]) };
    }
  }
  return null;
}

function applePair(url: URL): { pair: Pair; name?: string } | null {
  for (const key of ['ll', 'q', 'coordinate', 'sll', 'daddr']) {
    const pair = parseQueryPair(url.searchParams.get(key));
    if (pair) return { pair, name: clipName(url.searchParams.get('name')) };
  }
  return null;
}

function osmPair(url: URL): { pair: Pair; name?: string } | null {
  const mlat = parseNumber(url.searchParams.get('mlat'));
  const mlon = parseNumber(url.searchParams.get('mlon'));
  if (mlat !== null && mlon !== null) return { pair: { latitude: mlat, longitude: mlon } };
  const lat = parseNumber(url.searchParams.get('lat'));
  const lon = parseNumber(url.searchParams.get('lon'));
  if (lat !== null && lon !== null) return { pair: { latitude: lat, longitude: lon } };
  const hash = /(?:^|&)map=\d+(?:\.\d+)?\/(-?[\d.]+)\/(-?[\d.]+)/.exec(url.hash.slice(1));
  if (hash) {
    const hLat = parseNumber(hash[1]);
    const hLon = parseNumber(hash[2]);
    if (hLat !== null && hLon !== null) return { pair: { latitude: hLat, longitude: hLon } };
  }
  return null;
}

/** Lee un texto pegado: coordenadas, `geo:` o enlaces exactos de Google, Apple y OSM. */
export function parseLocation(text: string): LocationParseResult {
  if (typeof text !== 'string') return { ok: false, reason: 'not_found' };
  const input = text.trim();
  if (!input || input.length > MAX_INPUT_CHARS) return { ok: false, reason: 'not_found' };
  const direct = parsePair(input);
  if (direct) return finish(direct);
  if (/^geo:/i.test(input)) {
    const body = input.slice(4).split(/[?;]/, 1)[0] ?? '';
    const pair = parsePair(body);
    return pair ? finish(pair) : { ok: false, reason: 'not_found' };
  }
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return { ok: false, reason: 'not_found' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'not_found' };
  }
  const host = url.hostname.toLowerCase();
  if (SHORT_HOSTS.has(host)) return { ok: false, reason: 'short_link' };
  let decoded = input;
  try {
    decoded = decodeURIComponent(input);
  } catch {
    // Se usa la URL original si hay un escape roto.
  }
  const found = GOOGLE_HOSTS.has(host)
    ? googlePair(url, decoded)
    : APPLE_HOSTS.has(host)
      ? applePair(url)
      : OSM_HOSTS.has(host)
        ? osmPair(url)
        : null;
  if (!found) return { ok: false, reason: 'not_found' };
  return finish(found.pair, found.name);
}

/** Texto legible de las coordenadas para la burbuja, con punto decimal. */
export function formatCoordinates(latitude: number, longitude: number): string {
  const format = (value: number, digits: number): string => {
    if (!Number.isFinite(value)) return '';
    return value.toFixed(digits).replace(/\.?0+$/, '').replace(/^-0$/, '0');
  };
  return `${format(latitude, 5)}, ${format(longitude, 5)}`;
}
