import { graphicsStatus, quitApp, setGraphicsMode, setTitlebarStyle, setWindowBlur } from '../lib/tauri/graphics';
import type { GraphicsMode, GraphicsStatus, TitlebarStyle } from '../types/graphics';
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
    `Aceleración por GPU: ${status.accelerated ? 'sí' : 'no'}`,
    `Controlador NVIDIA propietario: ${status.nvidia ? 'sí' : 'no'}`,
    `WebKitGTK: ${status.webkitVersion}`,
    `Paquete: ${status.appImage ? 'AppImage' : 'del sistema'}`,
    `Rendimiento gráfico: ${status.mode === 'compatible' ? 'Compatible' : 'Automático'}`,
    `Ventana transparente: ${status.windowTransparent ? 'sí' : 'no'}`,
    `Desenfoque del escritorio: ${status.blur ? 'sí' : 'no'}`,
  ].join('\n');
}

function transparencyNote(status: GraphicsStatus): string {
  if (status.windowTransparent) {
    return `Deja ver el escritorio detrás de la ventana, ${status.blur ? 'desenfocado' : 'sin desenfoque'}.`;
  }
  if (!status.accelerated) return 'No disponible: este equipo dibuja sin aceleración por GPU.';
  if (status.mode === 'compatible') return 'No disponible en modo Compatible.';
  return 'No disponible: el escritorio no tiene un compositor activo.';
}

function setupTransparency(status: GraphicsStatus): void {
  const toggle = document.getElementById('linux-transparency') as HTMLButtonElement | null;
  const note = document.getElementById('linux-transparency-note');
  if (note) note.textContent = transparencyNote(status);
  if (!toggle) return;
  const root = document.documentElement;
  toggle.disabled = !status.windowTransparent;
  // Sin ventana transparente el control de transparencia no tiene nada que mostrar.
  const slider = document.getElementById('glass-transparency') as HTMLInputElement | null;
  if (slider) slider.disabled = !status.windowTransparent;
  toggle.setAttribute('aria-checked', String(root.classList.contains('linux-transparent')));
  toggle.addEventListener('click', () => {
    const on = !root.classList.contains('linux-transparent');
    root.classList.toggle('linux-transparent', on);
    toggle.setAttribute('aria-checked', String(on));
    remember(TRANSPARENCY_KEY, on);
    if (status.blur) void setWindowBlur(on).catch(() => {});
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

/** Muestra y conecta los ajustes gráficos; no hace nada fuera de Linux. */
export async function setupLinuxGraphics(version: string): Promise<void> {
  const status = await graphicsStatus();
  if (!status) return;
  for (const block of document.querySelectorAll('[data-linux-only]')) block.removeAttribute('hidden');
  setupTransparency(status);
  setupOwnBlur(status);
  document.getElementById('linux-quit')?.addEventListener('click', () => {
    void quitApp().catch(() => {});
  });
  setupMode(status);
  setupReport(status, version);
  setupTitlebar(status);
  setupPerfTest(status);
}
