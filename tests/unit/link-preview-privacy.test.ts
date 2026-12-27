import { describe, expect, test } from 'bun:test';
import { mayRequestLinkPreview, requestAllowedLinkPreview } from '../../src/scripts/link-preview-logic';

describe('privacidad de vistas previas', () => {
  const ready = { native: true, enabled: true, locked: false, editing: false, kind: 'direct' };
  test('no visita páginas si se apaga el ajuste', async () => {
    let requests = 0; const fetch = async () => { requests++; return 'ok'; };
    expect(await requestAllowedLinkPreview({ ...ready, enabled: false }, fetch)).toBeNull();
    expect(requests).toBe(0);
    expect(mayRequestLinkPreview({ ...ready, enabled: false })).toBe(false);
    expect(mayRequestLinkPreview(ready)).toBe(true);
  });
  test('no visita páginas con la aplicación bloqueada, editando o en canales', async () => {
    let requests = 0; const fetch = async () => { requests++; return 'ok'; };
    expect(await requestAllowedLinkPreview({ ...ready, locked: true }, fetch)).toBeNull();
    expect(requests).toBe(0);
    expect(mayRequestLinkPreview({ ...ready, locked: true })).toBe(false);
    expect(mayRequestLinkPreview({ ...ready, editing: true })).toBe(false);
    expect(mayRequestLinkPreview({ ...ready, kind: 'channel' })).toBe(false);
  });
});
