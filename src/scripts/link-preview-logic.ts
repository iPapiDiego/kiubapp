/** Primer enlace escrito, sin puntuación de cierre. */
export function firstLink(text: string): string | null {
  const matches = text.match(/https?:\/\/[^\p{White_Space}\uFEFF<>"']+/giu) ?? [];
  for (const match of matches) {
    const opens: Record<string, number> = { ')': 0, ']': 0, '}': 0 };
    const closes: Record<string, number> = { ')': 0, ']': 0, '}': 0 };
    const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
    for (const char of match) {
      const closing = pairs[char];
      if (closing) opens[closing] = (opens[closing] ?? 0) + 1;
      else if (Object.hasOwn(closes, char)) closes[char] = (closes[char] ?? 0) + 1;
    }
    let end = match.length;
    while (end > 0) {
      const last = match[end - 1]!;
      if ('.,!?;:'.includes(last)) { end--; continue; }
      if ((closes[last] ?? 0) > (opens[last] ?? 0)) { closes[last] = closes[last]! - 1; end--; continue; }
      break;
    }
    const candidate = match.slice(0, end);
    try {
      const url = new URL(candidate);
      if ((url.protocol === 'http:' || url.protocol === 'https:') && url.hostname) return candidate;
    } catch { /* No es una URL completa. */ }
  }
  return null;
}

/** Reserva el formato grande solo para imágenes suficientemente anchas. */
export function linkCardLayout(width: number, height: number): 'large' | 'compact' {
  const ratio = width / height;
  return Number.isFinite(ratio) && width >= 400 && height > 0 && ratio >= 1.3 && ratio <= 2.4 ? 'large' : 'compact';
}

/** Impide iniciar visitas en situaciones donde la vista previa no está permitida. */
export function mayRequestLinkPreview(state: { native: boolean; enabled: boolean; locked: boolean; editing: boolean; kind: string }): boolean {
  return state.native && state.enabled && !state.locked && !state.editing && state.kind !== 'channel' && state.kind !== 'broadcast';
}

/** No invoca al proveedor cuando la política local impide visitar la página. */
export async function requestAllowedLinkPreview<T>(state: { native: boolean; enabled: boolean; locked: boolean; editing: boolean; kind: string }, request: () => Promise<T>): Promise<T | null> {
  return mayRequestLinkPreview(state) ? request() : null;
}

/** Evita visitar un dominio todavía incompleto mientras se escribe. */
export function hasCompleteLinkHost(link: string, text = link): boolean {
  try {
    const start = text.indexOf(link);
    const raw = start < 0 ? link : text.slice(start).match(/^https?:\/\/[^\p{White_Space}\uFEFF<>"']+/iu)?.[0] ?? link;
    const terminated = start >= 0 && start + raw.length < text.length && /[\p{White_Space}\uFEFF]/u.test(text[start + raw.length]!);
    const clean = raw.replace(terminated ? /[.,!?;:)\]}]+$/ : /[,!?;:)\]}]+$/, '');
    const host = new URL(clean).hostname;
    return host.includes('.') && !host.endsWith('.');
  } catch { return false; }
}
