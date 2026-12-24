/** Recorre variantes y escenarios midiendo fotogramas. Cancelable y con tope de 60 s. */
import { setWindowBlur } from '../../lib/tauri/graphics';
import type { GraphicsStatus } from '../../types/graphics';
import { formatStats, percentile, summarize, type FrameSample } from './metrics';
import { buildScene, type Scene } from './scene';

const SCENARIO_MS = 1600;
const LIMIT_MS = 60_000;

interface Variant {
  label: string;
  /** Clase de `<html>` que se pone, o se quita si `remove`. */
  className?: string;
  remove?: boolean;
}

const VARIANTS: Variant[] = [
  { label: 'Tal como está' },
  { label: 'Sin transparencia', className: 'linux-transparent', remove: true },
  { label: 'Sin bordes ni degradados', className: 'perf-no-borders' },
  { label: 'Sin sombras', className: 'perf-no-shadows' },
  { label: 'Sin máscaras ni esquinas', className: 'perf-no-corners' },
  { label: 'Sin animaciones', className: 'perf-no-motion' },
];

const frame = (): Promise<number> => new Promise((done) => requestAnimationFrame(done));

interface Scenario {
  label: string;
  step(scene: Scene, index: number, elapsed: number): void;
}

const bounce = (value: number, max: number): number => {
  const turn = value % (max * 2);
  return turn > max ? max * 2 - turn : turn;
};

const SCENARIOS: Scenario[] = [
  { label: 'Desplazar lista', step: (scene, index) => scene.list.scrollTo(bounce(index * 40, scene.list.max)) },
  { label: 'Desplazar chat', step: (scene, index) => scene.chat.scrollTo(bounce(index * 40, scene.chat.max)) },
  { label: 'Cambiar sección', step: (scene, index) => { if (index % 18 === 0) scene.switchSection(); } },
  { label: 'Abrir menú', step: (scene, index) => { if (index % 15 === 0) scene.toggleMenu(); } },
];

async function measure(scene: Scene, scenario: Scenario, signal: AbortSignal): Promise<FrameSample[]> {
  const samples: FrameSample[] = [];
  const start = await frame();
  let last = start;
  for (let index = 0; !signal.aborted && last - start < SCENARIO_MS; index += 1) {
    const before = performance.now();
    scenario.step(scene, index, last - start);
    void scene.root.offsetHeight;
    const js = performance.now() - before;
    const now = await frame();
    samples.push({ total: now - last, js });
    last = now;
  }
  return samples.slice(1);
}

async function refreshInterval(): Promise<number> {
  const deltas: number[] = [];
  let last = await frame();
  for (let i = 0; i < 40; i += 1) {
    const now = await frame();
    deltas.push(now - last);
    last = now;
  }
  return percentile(deltas, 0.5) || 1000 / 60;
}

function header(status: GraphicsStatus, refreshMs: number): string[] {
  return [
    `Prueba de rendimiento · compilación ${status.build}`,
    `Refresco: ${Math.round(1000 / refreshMs)} Hz (medido en reposo) · escala ${window.devicePixelRatio} · ventana ${window.innerWidth}×${window.innerHeight}`,
    `Backend: ${status.backend} · DMABUF: ${status.dmabuf ? 'sí' : 'no'} · pintado: ${status.cpuPainting ? 'CPU' : 'Skia GPU'} · modo ${status.mode === 'compatible' ? 'Compatible' : 'Automático'}`,
    `WebKitGTK ${status.webkitVersion} · transparente: ${status.windowTransparent ? 'sí' : 'no'} · desenfoque: ${status.blur ? 'sí' : 'no'} · NVIDIA: ${status.nvidia ? 'sí' : 'no'}`,
  ];
}

export async function runPerfTest(
  status: GraphicsStatus,
  signal: AbortSignal,
  progress: (text: string) => void,
): Promise<string> {
  const root = document.documentElement;
  root.classList.add('perf-running');
  const scene = buildScene(window.innerHeight - 60);
  const deadline = performance.now() + LIMIT_MS;
  try {
    const refreshMs = await refreshInterval();
    const lines = header(status, refreshMs);
    for (const [position, variant] of VARIANTS.entries()) {
      if (signal.aborted || performance.now() > deadline) break;
      const had = variant.className ? root.classList.contains(variant.className) : false;
      // Quitar algo que no está puesto repetiría la medida base.
      if (variant.remove && !had) continue;
      progress(`Midiendo ${position + 1} de ${VARIANTS.length}: ${variant.label}`);
      if (variant.className) root.classList.toggle(variant.className, !variant.remove);
      if (variant.remove && status.blur) await setWindowBlur(false).catch(() => {});
      lines.push('', variant.label);
      for (const scenario of SCENARIOS) {
        if (signal.aborted || performance.now() > deadline) break;
        const samples = await measure(scene, scenario, signal);
        lines.push(formatStats(scenario.label, summarize(samples, refreshMs)));
      }
      if (variant.className) root.classList.toggle(variant.className, had);
      if (variant.remove && status.blur) await setWindowBlur(true).catch(() => {});
    }
    if (signal.aborted) lines.push('', 'Cancelada: resultados parciales.');
    return lines.join('\n');
  } finally {
    scene.remove();
    root.classList.remove('perf-running');
  }
}
