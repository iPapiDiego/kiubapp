import type { OlderPhase } from './conversation-older';

export interface DemoHistoryState {
  sync: 'syncing' | 'stalled' | null;
  notice: boolean;
  older: OlderPhase | null;
}

/** Datos demo por URL para ver avance, aviso y estados de la parte alta. */
export function readDemoHistory(search?: string): DemoHistoryState {
  let query = search;
  if (query === undefined) {
    query = typeof location === 'undefined' ? '' : location.search;
  }
  const params = new URLSearchParams(query);
  const demo = params.get('demo');
  const olderParam = params.get('demoOlder');
  const older = olderParam === 'requesting' || olderParam === 'done' ||
    olderParam === 'timeout' || olderParam === 'offline' || olderParam === 'no_anchor'
    ? olderParam
    : null;
  let sync: DemoHistoryState['sync'] = null;
  if (demo === 'stalled') sync = 'stalled';
  else if (demo === 'syncing') sync = 'syncing';
  else if (demo === 'notice' || demo === 'none' || demo === 'older' || older) sync = null;
  else sync = 'syncing';
  return { sync, notice: demo === 'notice', older };
}
