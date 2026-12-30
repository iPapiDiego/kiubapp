import type { NewChatAction, NewChatContact, NewChatResult } from '../types/new-chat';

export function looksLikeNumber(input: string): boolean {
  const value = input.trim();
  if (/^[+\d\s()-]+$/.test(value)) return /\d/.test(value);
  try {
    const url = new URL(/^(?:wa\.me|api\.whatsapp\.com)\//i.test(value) ? `https://${value}` : value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port || url.hash) return false;
    if (url.hostname.toLowerCase() === 'wa.me') return /^\/\+?\d+$/.test(decodeURIComponent(url.pathname));
    return url.hostname.toLowerCase() === 'api.whatsapp.com' && url.pathname === '/send'
      && url.searchParams.getAll('phone').length === 1 && /^\+?\d+$/.test(phoneFromUrl(url));
  } catch { return false; }
}

function phoneFromUrl(url: URL): string {
  const phone = url.searchParams.get('phone') ?? '';
  return phone.startsWith(' ') ? `+${phone.trimStart()}` : phone;
}

/** Descarta el texto opcional de los enlaces antes de cruzar IPC. */
export function numberSearchInput(input: string): string {
  const value = input.trim();
  if (!looksLikeNumber(value) || /^[+\d\s()-]+$/.test(value)) return value;
  const url = new URL(/^(?:wa\.me|api\.whatsapp\.com)\//i.test(value) ? `https://${value}` : value);
  return url.hostname.toLowerCase() === 'wa.me' ? decodeURIComponent(url.pathname).slice(1) : phoneFromUrl(url);
}

const collator = new Intl.Collator('es', { sensitivity: 'base' });
export function matchingContacts(contacts: NewChatContact[], query: string): NewChatContact[] {
  const text = query.trim().toLocaleLowerCase();
  const digits = text.replace(/\D/g, '');
  return contacts.filter((contact) => !text ? Boolean(contact.saved || contact.own) : contact.name.toLocaleLowerCase().includes(text)
    || Boolean(digits && contact.phone.replace(/\D/g, '').includes(digits)))
    .slice().sort((a, b) => Number(Boolean(b.own)) - Number(Boolean(a.own))
      || Number(Boolean(b.saved)) - Number(Boolean(a.saved)) || collator.compare(a.name, b.name));
}

export const isRetryable = (status: string | undefined): boolean =>
  status === 'unavailable' || status === 'offline' || status === 'limited';

/** Índice absoluto de la siguiente fila, independiente de la ventana pintada. */
export function newChatMoveFocus(index: number, key: 'ArrowUp' | 'ArrowDown', count: number): number {
  return Math.min(count - 1, Math.max(-1, index + (key === 'ArrowDown' ? 1 : -1)));
}

export const shouldCloseNewChat = (hasDialog: boolean, consumed: boolean): boolean => !hasDialog && !consumed;

export const shouldDismissNewChat = (kind: 'open' | 'panel', value: string): boolean =>
  kind === 'open' ? Boolean(value) : value === 'archived';

type Request = (action: NewChatAction, input: string) => Promise<NewChatResult>;
/** Invalidates prior responses as soon as input changes or the panel closes. */
export function createNumberSearch(request: Request, changed: () => void = () => {}) {
  let revision = 0;
  let input = '';
  let value: NewChatResult | null = null;
  let busy = false;
  let phase: 'prepare' | 'lookup' | null = null;
  async function run(action: 'prepare' | 'lookup', next: string): Promise<void> {
    const current = ++revision;
    input = next;
    value = null; busy = true; phase = action; changed();
    try {
      const result = await request(action, next);
      if (current === revision) value = result;
    } catch {
      if (current === revision) value = { status: 'unavailable' };
    } finally {
      if (current === revision) { busy = false; phase = null; changed(); }
    }
  }
  return {
    prepare: (next: string) => run('prepare', next),
    lookup: () => run('lookup', input),
    clear: () => { revision += 1; value = null; input = ''; busy = false; phase = null; changed(); },
    result: () => value,
    busy: () => busy,
    phase: () => phase,
  };
}
