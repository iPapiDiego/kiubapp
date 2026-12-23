/** Si el aviso de llamada puede ofrecer la app oficial: se pregunta una sola vez. */
import { isTauriRuntime } from '../lib/platform';
import { waOfficialAppInstalled } from '../lib/tauri/wa';

/** Recuerda la primera respuesta; un fallo da `false` y se reintenta la próxima vez. */
export function cachedOnce(ask: () => Promise<boolean>): () => Promise<boolean> {
  let pending: Promise<boolean> | null = null;
  return () => {
    pending ??= ask().catch(() => {
      pending = null;
      return false;
    });
    return pending;
  };
}

export const officialAppInstalled = cachedOnce(async () =>
  isTauriRuntime() ? waOfficialAppInstalled() : true,
);
