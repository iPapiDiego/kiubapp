/** Medición de la interfaz construida (modo demo, datos inventados) en Chrome sin ventana. */
import { launchChrome, makeTempDir } from './chrome';
import { median } from './stats';

const STARTUP_PROBE = `
(() => {
  const state = { listAt: null };
  window.__kiubPerf = state;
  const check = () => {
    const view = document.getElementById('chats-view');
    const rows = document.querySelectorAll('#chats-pane .chat-row');
    if (view && !view.hidden && rows.length >= 4) {
      if (state.listAt === null) {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          if (state.listAt === null) state.listAt = performance.now();
        }));
      }
      return;
    }
    requestAnimationFrame(check);
  };
  requestAnimationFrame(check);
})();
`;

const SWITCH_SCRIPT = `
(async () => {
  const rows = () => [...document.querySelectorAll('#chats-pane .chat-row')];
  const nameOf = (row) => row.querySelector('.font-title.truncate')?.textContent?.trim() ?? '';
  const ready = (name) => {
    const panel = document.getElementById('conversation-slot');
    if (!panel) return false;
    const header = panel.querySelector('main[aria-label="Conversación activa"] h2 button')?.textContent?.trim();
    const log = panel.querySelector('[role="log"]');
    return header === name && log !== null && log.textContent.trim().length > 0;
  };
  const waitFor = (predicate, timeoutMs = 5000) => new Promise((resolve, reject) => {
    if (predicate()) { resolve(); return; }
    const start = performance.now();
    let finished = false;
    const observer = new MutationObserver(() => { if (predicate()) finish(); });
    const timer = setTimeout(() => finish(new Error('Tiempo de espera agotado al cambiar de chat')), timeoutMs);
    const finish = (error) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      observer.disconnect();
      if (error) reject(error); else resolve();
    };
    observer.observe(document.getElementById('conversation-slot'), {
      subtree: true, childList: true, characterData: true, attributes: true,
    });
  });
  const clickAndWait = async (row) => {
    const name = nameOf(row);
    const start = performance.now();
    const done = waitFor(() => ready(name));
    row.click();
    await done;
    document.getElementById('conversation-slot')?.getBoundingClientRect();
    return performance.now() - start;
  };
  const initial = rows();
  if (initial.length < 2) throw new Error('La lista de chats necesita al menos dos filas');
  await clickAndWait(initial[0]);
  const samples = [];
  for (let i = 0; i < 12; i += 1) {
    const current = rows();
    const index = (i % (current.length - 1)) + 1;
    samples.push(await clickAndWait(current[index]));
  }
  return samples;
})()
`;

const TWENTY_CHATS_SCRIPT = `
(async () => {
  const waitUntil = (predicate, timeoutMs = 8000) => new Promise((resolve, reject) => {
    const start = performance.now();
    const check = () => {
      let ok = false;
      try { ok = predicate(); } catch { ok = false; }
      if (ok) resolve();
      else if (performance.now() - start > timeoutMs) reject(new Error('Tiempo de espera agotado al abrir 20 chats'));
      else requestAnimationFrame(check);
    };
    check();
  });
  const nameOf = (row) => row.querySelector('.font-title.truncate')?.textContent?.trim() ?? '';
  const ready = (name) => {
    const panel = document.getElementById('conversation-slot');
    if (!panel) return false;
    const header = panel.querySelector('main[aria-label="Conversación activa"] h2 button')?.textContent?.trim();
    const log = panel.querySelector('[role="log"]');
    return header === name && log !== null && log.textContent.trim().length > 0;
  };
  const openAll = async (selector, max) => {
    const rows = [...document.querySelectorAll(selector)];
    for (let i = 0; i < Math.min(rows.length, max); i += 1) {
      const row = rows[i];
      const name = nameOf(row);
      row.click();
      await waitUntil(() => ready(name));
    }
    return Math.min(rows.length, max);
  };
  const clickRail = async (section, paneSelector, minRows) => {
    const rail = document.querySelector('[data-section="' + section + '"]');
    if (!(rail instanceof HTMLElement)) throw new Error('No se encontró la sección ' + section);
    rail.click();
    await waitUntil(() => {
      const pane = document.querySelector(paneSelector);
      return pane !== null && !pane.hidden && pane.querySelectorAll('.chat-row').length >= minRows;
    });
  };
  let opened = 0;
  // 6 chats activos (ya abiertos en el cambio de chats, se asegura su apertura).
  opened += await openAll('#chats-pane .chat-row', 6);
  await clickRail('channels', '#channels-pane', 3);
  opened += await openAll('#channels-pane .chat-row', 3);
  await clickRail('communities', '#communities-pane', 9);
  opened += await openAll('#communities-pane .chat-row', 9);
  await clickRail('archived', '#chats-pane', 3);
  await waitUntil(() => document.querySelector('#chats-pane h1')?.textContent?.trim() === 'Archivados');
  opened += await openAll('#chats-pane .chat-row', 2);
  if (opened < 20) throw new Error('Solo se abrieron ' + opened + ' chats');
  return { opened: 20 };
})()
`;

export interface UiRun {
  startupMs: number;
  chatSwitchMs: number;
  memoryAfter20ChatsMb: number;
  switches: number;
}

async function readHeapMb(page: Awaited<ReturnType<typeof launchChrome>>['page']): Promise<number> {
  await page.send('HeapProfiler.collectGarbage');
  const used = await page.evaluate<number>('performance.memory ? performance.memory.usedJSHeapSize : 0');
  if (typeof used === 'number' && used > 0) return used / (1024 * 1024);
  const metrics = await page.send<{ metrics: { name: string; value: number }[] }>('Performance.getMetrics');
  const heap = metrics.metrics.find((metric) => metric.name === 'JSHeapUsedSize');
  return (heap?.value ?? 0) / (1024 * 1024);
}

/** Una repetición completa: arranque, cambio de chats y memoria tras abrir 20 chats. */
export async function measureUiOnce(origin: string, tmpRoot: string): Promise<UiRun> {
  const chrome = await launchChrome(tmpRoot);
  const errors: string[] = [];
  try {
    const { page } = chrome;
    page.on('Runtime.exceptionThrown', (params) => {
      const details = params as { exceptionDetails?: { exception?: { description?: string }; text?: string } };
      errors.push(details.exceptionDetails?.exception?.description ?? details.exceptionDetails?.text ?? 'excepción');
    });
    page.on('Runtime.consoleAPICalled', (params) => {
      const entry = params as { type?: string; args?: { value?: unknown; description?: string }[] };
      if (entry.type !== 'error') return;
      errors.push(entry.args?.map((arg) => String(arg.value ?? arg.description ?? '')).join(' ') ?? 'console.error');
    });
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Performance.enable');
    await page.send('HeapProfiler.enable');
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 1200,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await page.send('Page.addScriptToEvaluateOnNewDocument', { source: STARTUP_PROBE });
    await page.send('Page.navigate', { url: `${origin}/` });
    const deadline = Date.now() + 15_000;
    let startupMs = 0;
    while (Date.now() < deadline) {
      try {
        const value = await page.evaluate<number | null>('window.__kiubPerf?.listAt ?? null');
        if (typeof value === 'number' && value > 0) {
          startupMs = value;
          break;
        }
      } catch {
        // El contexto de la página aún se está creando.
      }
      await Bun.sleep(5);
    }
    if (!startupMs) {
      throw new Error(`La lista no apareció a tiempo${errors.length ? `: ${errors.slice(-3).join(' | ')}` : ''}`);
    }
    const switches = await page.evaluate<number[]>(SWITCH_SCRIPT, true);
    await page.evaluate(TWENTY_CHATS_SCRIPT, true);
    const memoryAfter20ChatsMb = await readHeapMb(page);
    return {
      startupMs,
      chatSwitchMs: median(switches),
      memoryAfter20ChatsMb,
      switches: switches.length,
    };
  } finally {
    await chrome.close();
  }
}

export interface UiMeasurement {
  warmup: UiRun;
  runs: UiRun[];
  metricSamples: {
    startupMs: number[];
    chatSwitchMs: number[];
    memoryAfter20ChatsMb: number[];
  };
  extra: {
    chatSwitchMedianOfRunsMs: number;
  };
}

/** Calentamiento + repeticiones sobre la misma carpeta compilada. */
export async function measureUi(
  dist: string,
  runs: number,
  warmups: number,
  tmpRoot: string,
): Promise<UiMeasurement> {
  const { serveFrontend } = await import('./chrome');
  const server = serveFrontend(dist);
  const runRoot = makeTempDir(`${tmpRoot}/ui-`);
  try {
    const warmupResults: UiRun[] = [];
    for (let i = 0; i < warmups; i += 1) warmupResults.push(await measureUiOnce(server.origin, runRoot));
    const measured: UiRun[] = [];
    for (let i = 0; i < runs; i += 1) measured.push(await measureUiOnce(server.origin, runRoot));
    const chatSwitchMs = measured.map((run) => run.chatSwitchMs);
    return {
      warmup: warmupResults[warmupResults.length - 1] ?? {
        startupMs: 0,
        chatSwitchMs: 0,
        memoryAfter20ChatsMb: 0,
        switches: 0,
      },
      runs: measured,
      metricSamples: {
        startupMs: measured.map((run) => run.startupMs),
        chatSwitchMs,
        memoryAfter20ChatsMb: measured.map((run) => run.memoryAfter20ChatsMb),
      },
      extra: { chatSwitchMedianOfRunsMs: median(chatSwitchMs) },
    };
  } finally {
    server.stop();
  }
}
