import { invoke } from '@tauri-apps/api/core';
import type { GraphicsMode, GraphicsStatus } from '../../types/graphics';

/** Estado gráfico; `null` fuera de Linux. */
export function graphicsStatus(): Promise<GraphicsStatus | null> {
  return invoke<GraphicsStatus | null>('graphics_status');
}

/** Enciende o apaga el desenfoque del escritorio. */
export function setWindowBlur(enabled: boolean): Promise<void> {
  return invoke<void>('set_window_blur', { enabled });
}

/** Sale de la app (en Linux puede no haber bandeja). */
export function quitApp(): Promise<void> {
  return invoke<void>('quit_app');
}

/** Guarda el modo gráfico; se aplica al reiniciar. */
export function setGraphicsMode(mode: GraphicsMode): Promise<void> {
  return invoke<void>('set_graphics_mode', { mode });
}
