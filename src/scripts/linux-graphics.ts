import { graphicsStatus, quitApp, setFluidScrolling, setGraphicsMode, setTitlebarStyle, setWindowBlur, setWindowTransparency } from '../lib/tauri/graphics';
import type { GraphicsMode, GraphicsStatus, TitlebarStyle } from '../types/graphics';
import { SMOOTH_SCROLL_KEY } from './smooth-wheel';
import { setupPerfTest } from './linux-perf/setup';

export const TRANSPARENCY_KEY = 'linux-transparency';
export const OWN_BLUR_KEY = 'linux-own-blur';

function remember(key: string, on: boolean): void {
  try {
    window.localStorage.setItem(key, on ? 'on' : 'off');
  } catch {
    // Sin almacenamiento el ajuste vale hasta cerrar la app.
  }
}

/** Texto para «Acerca de» y el botón Copiar. Sin datos personales. */
export function graphicsReport(status: GraphicsStatus, version: string): string {
  return [
    `KiubApp ${version}`.trim(),
    `Compilación: ${status.build ?? 'local'}`,
    `Sesión: ${status.session}`,
    `Escritorio: ${status.desktop}`,
    `Ventanas: ${status.backend}`,
    `Composición por GPU: ${status.accelerated ? 'sí' : 'no'}`,
    `Variables gráficas del entorno: ${status.environment.join(', ') || 'ninguna'}`,
    `Controlador NVIDIA propietario: ${status.nvidia ? 'sí' : 'no'}`,
    `WebKitGTK: ${status.webkitVersion}`,
    `Paquete: ${status.appImage ? 'AppImage' : 'del sistema'}`,
    `Rendimiento gráfico: ${status.mode === 'compatible' ? 'Compatible' : 'Automático'}`,
    `Ventana transparente: ${status.windowTransparent ? 'sí' : 'no'}`,
    `Barra: ${status.titlebar === 'integrated' ? 'integrada' : 'del sistema'}`,
    `DMABUF: ${status.dmabuf ? 'sí' : 'no'}`,
    `Repintado parcial: ${status.damage ? 'sí' : 'no'}`,
    `Modo seguro: ${status.safeMode ? 'sí' : 'no'}`,
    `Desenfoque del escritorio: ${status.blur ? 'sí' : 'no'}`,
    `Fluidez alta: ${status.fluidActive ? 'sí' : 'no'}`,
  ].join('\n');
}

const RESTART = 'Guardado. Sal de la app y vuelve a abrirla para aplicarlo.';

export function transparencyNote(status: GraphicsStatus): string {
  if (status.windowTransparent) {
    return `Deja ver el escritorio detrás de la ventana, ${status.blur ? 'desenfocado' : 'sin desenfoque'}.`;
  }
  if (status.safeMode) return 'No disponible en modo seguro.';
  if (status.mode === 'compatible') return 'No disponible en modo Compatible.';
  if (!status.dmabuf) return 'No disponible sin DMABUF: la ventana puede quedar en blanco.';
  if (!status.accelerated) return 'No disponible: este equipo dibuja sin aceleración por GPU.';
  if (!status.transparencyAvailable) return 'No disponible: el escritorio no tiene un compositor activo.';
  return 'Apagada. Se aplica al reiniciar.';
}

function setupTransparency(status: GraphicsStatus): void {
  const toggle = document.getElementById('linux-transparency') as HTMLButtonElement | null;
  const note = document.getElementById('linux-transparency-note');
  if (note) note.textContent = transparencyNote(status);
  const root = document.documentElement;
  // Sin ventana transparente el control de transparencia no tiene nada que mostrar.
  const slider = document.getElementById('glass-transparency') as HTMLInputElement | null;
  if (slider) slider.disabled = !status.windowTransparent;
  if (!toggle) return;
  toggle.disabled = !status.windowTransparent && !status.transparencyAvailable;
  const shown = status.windowTransparent ? root.classList.contains('linux-transparent') : status.transparencyWanted;
  toggle.setAttribute('aria-checked', String(shown));
  toggle.addEventListener('click', () => {
    const on = toggle.getAttribute('aria-checked') !== 'true';
    toggle.setAttribute('aria-checked', String(on));
    remember(TRANSPARENCY_KEY, on);
    if (status.windowTransparent) {
      // Se ve al momento; el ajuste guardado decide cómo nace la próxima ventana.
      root.classList.toggle('linux-transparent', on);
      if (status.blur) void setWindowBlur(on).catch(() => {});
    }
    void setWindowTransparency(on)
      .then(() => {
        if (note && !status.windowTransparent) note.textContent = RESTART;
      })
      .catch(() => {
        if (note) note.textContent = 'No se pudo guardar el ajuste.';
      });
  });
  // Apagada de antes: que el compositor no desenfoque una ventana opaca.
  if (status.blur && !root.classList.contains('linux-transparent')) void setWindowBlur(false).catch(() => {});
}

/** Para compositores que desenfocan solos (Hyprland, SwayFX, picom): la app no puede saberlo. */
function setupOwnBlur(status: GraphicsStatus): void {
  const toggle = document.getElementById('linux-own-blur') as HTMLButtonElement | null;
  if (!toggle) return;
  const root = document.documentElement;
  toggle.disabled = !status.windowTransparent || status.blur;
  toggle.setAttribute('aria-checked', String(root.classList.contains('linux-blur')));
  toggle.addEventListener('click', () => {
    const on = !root.classList.contains('linux-blur');
    root.classList.toggle('linux-blur', on);
    toggle.setAttribute('aria-checked', String(on));
    remember(OWN_BLUR_KEY, on);
  });
}

function setupMode(status: GraphicsStatus): void {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-graphics-mode]')];
  const note = document.getElementById('linux-graphics-note');
  const select = (mode: string | undefined): void => {
    for (const button of buttons) {
      button.setAttribute('aria-pressed', String(button.dataset.graphicsMode === mode));
    }
  };
  select(status.mode);
  for (const button of buttons) {
    button.addEventListener('click', () => {
      const mode = button.dataset.graphicsMode as GraphicsMode;
      void setGraphicsMode(mode)
        .then(() => {
          select(mode);
          if (note) note.textContent = 'Guardado. Sal de la app y vuelve a abrirla para aplicarlo.';
        })
        .catch(() => {
          if (note) note.textContent = 'No se pudo guardar el ajuste.';
        });
    });
  }
}

function setupTitlebar(status: GraphicsStatus): void {
  const buttons = [...document.querySelectorAll<HTMLButtonElement>('[data-titlebar]')];
  const note = document.getElementById('linux-titlebar-note');
  const select = (style: string | undefined): void => {
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.titlebar === style));
  };
  select(status.titlebar);
  for (const button of buttons) {
    button.addEventListener('click', () => {
      const style = button.dataset.titlebar as TitlebarStyle;
      void setTitlebarStyle(style)
        .then(() => {
          select(style);
          if (note) note.textContent = 'Guardado. Sal de la app y vuelve a abrirla para aplicarlo.';
        })
        .catch(() => {
          if (note) note.textContent = 'No se pudo guardar el ajuste.';
        });
    });
  }
}

function setupReport(status: GraphicsStatus, version: string): void {
  const text = graphicsReport(status, version);
  const output = document.getElementById('linux-graphics-report');
  const result = document.getElementById('linux-graphics-copied');
  if (output) output.textContent = text;
  document.getElementById('linux-graphics-copy')?.addEventListener('click', () => {
    void navigator.clipboard
      .writeText(text)
      .then(() => {
        if (result) result.textContent = 'Copiado';
      })
      .catch(() => {
        if (result) result.textContent = 'No se pudo copiar; selecciona el texto.';
      });
  });
}

/** Se aplica al momento: la rueda lo lee en cada muesca. */
function setupSmoothScroll(): void {
  const toggle = document.getElementById('linux-smooth-scroll');
  if (!toggle) return;
  let on = true;
  try {
    on = window.localStorage.getItem(SMOOTH_SCROLL_KEY) !== 'off';
  } catch {
    // Sin almacenamiento queda encendido.
  }
  toggle.setAttribute('aria-checked', String(on));
  toggle.addEventListener('click', () => {
    on = !on;
    toggle.setAttribute('aria-checked', String(on));
    remember(SMOOTH_SCROLL_KEY, on);
  });
}

export function fluidNote(status: GraphicsStatus): string {
  if (!status.nvidia || status.session !== 'Wayland') return 'Solo hace falta con NVIDIA en Wayland.';
  if (status.safeMode) return 'No disponible en modo seguro.';
  const state = status.fluidActive ? 'Activa' : status.fluidWanted ? 'Encendida, pero este equipo no la necesita o aún no se ha reiniciado' : 'Apagada';
  return `${state}. Desplazamiento por encima de 60 Hz; gasta más GPU. Se aplica al reiniciar.`;
}

function setupFluid(status: GraphicsStatus): void {
  const toggle = document.getElementById('linux-fluid') as HTMLButtonElement | null;
  const note = document.getElementById('linux-fluid-note');
  if (note) note.textContent = fluidNote(status);
  if (!toggle) return;
  toggle.disabled = !status.nvidia || status.session !== 'Wayland' || status.safeMode;
  toggle.setAttribute('aria-checked', String(status.fluidWanted));
  toggle.addEventListener('click', () => {
    const on = toggle.getAttribute('aria-checked') !== 'true';
    toggle.setAttribute('aria-checked', String(on));
    void setFluidScrolling(on)
      .then(() => {
        if (note) note.textContent = RESTART;
      })
      .catch(() => {
        if (note) note.textContent = 'No se pudo guardar el ajuste.';
      });
  });
}

/** Muestra y conecta los ajustes gráficos; no hace nada fuera de Linux. */
export async function setupLinuxGraphics(version: string): Promise<void> {
  const status = await graphicsStatus();
  if (!status) return;
  for (const block of document.querySelectorAll('[data-linux-only]')) block.removeAttribute('hidden');
  setupTransparency(status);
  setupOwnBlur(status);
  setupSmoothScroll();
  document.getElementById('linux-quit')?.addEventListener('click', () => {
    void quitApp().catch(() => {});
  });
  setupMode(status);
  setupFluid(status);
  setupReport(status, version);
  setupTitlebar(status);
  setupPerfTest(status);
}
