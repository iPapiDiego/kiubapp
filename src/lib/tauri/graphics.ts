import { invoke } from '@tauri-apps/api/core';
import type { GraphicsMode, GraphicsStatus, GraphicsTest, TitlebarStyle } from '../../types/graphics';

/** Estado gráfico; `null` fuera de Linux. */
export function graphicsStatus(): Promise<GraphicsStatus | null> {
  return invoke<GraphicsStatus | null>('graphics_status');
}

/** Enciende o apaga el desenfoque del escritorio. */
export function setWindowBlur(enabled: boolean): Promise<void> {
  return invoke<void>('set_window_blur', { enabled });
}

/** Barra integrada o del sistema; se aplica al reiniciar. */
export function setTitlebarStyle(style: TitlebarStyle): Promise<void> {
  return invoke<void>('set_titlebar_style', { style });
}

/** Deja preparada una variante gráfica para el próximo arranque. */
export function setGraphicsTest(test: GraphicsTest): Promise<void> {
  return invoke<void>('set_graphics_test', { test });
}

/** Guarda «Ventana transparente»; desde una ventana opaca se aplica al reiniciar. */
export function setWindowTransparency(enabled: boolean): Promise<void> {
  return invoke<void>('set_window_transparency', { enabled });
}

/** Guarda «Fluidez alta» (experimental); se aplica al reiniciar. */
export function setFluidScrolling(enabled: boolean): Promise<void> {
  return invoke<void>('set_fluid_scrolling', { enabled });
}

/** Avisa de que la interfaz se pintó y sigue viva. */
export function confirmStartup(): Promise<void> {
  return invoke<void>('confirm_startup');
}

/** Sale de la app (en Linux puede no haber bandeja). */
export function quitApp(): Promise<void> {
  return invoke<void>('quit_app');
}

/** Guarda el modo gráfico; se aplica al reiniciar. */
export function setGraphicsMode(mode: GraphicsMode): Promise<void> {
  return invoke<void>('set_graphics_mode', { mode });
}
