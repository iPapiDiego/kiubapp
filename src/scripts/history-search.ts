/** «Buscar más»: historial bajo demanda de los chats recientes; no borra nada. */
export const HISTORY_SEARCH_LIMIT = 10;

export interface HistorySearchResult {
  found: number;
  offline: boolean;
}

type AskOlder = (jid: string) => Promise<{ status: string; messages: readonly unknown[] }>;

/** Pide de uno en uno para no competir con las peticiones del usuario. */
export async function searchOlderHistory(
  jids: readonly string[],
  ask: AskOlder,
): Promise<HistorySearchResult> {
  let found = 0;
  for (const jid of jids.slice(0, HISTORY_SEARCH_LIMIT)) {
    try {
      const result = await ask(jid);
      if (result.status === 'offline') return { found, offline: true };
      found += result.messages.length;
    } catch {
      // Un chat que falla no impide probar los siguientes.
    }
  }
  return { found, offline: false };
}

export function historySearchSummary({ found, offline }: HistorySearchResult): string {
  if (offline) return 'Sin conexión con el teléfono. Ábrelo y vuelve a intentarlo.';
  if (found === 0) return 'El teléfono no envió mensajes más antiguos.';
  return found === 1 ? 'Llegó 1 mensaje más antiguo.' : `Llegaron ${found} mensajes más antiguos.`;
}
