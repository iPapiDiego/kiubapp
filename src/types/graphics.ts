/** Ajuste «Rendimiento gráfico» (solo Linux). */
export type GraphicsMode = 'automatic' | 'compatible';

/** Estado gráfico sin datos personales. */
export interface GraphicsStatus {
  mode: GraphicsMode;
  windowTransparent: boolean;
  session: 'Wayland' | 'X11';
  desktop: string;
  accelerated: boolean;
  nvidia: boolean;
  webkitVersion: string;
  appImage: boolean;
  /** Backend real de GDK. */
  backend: 'Wayland nativo' | 'XWayland' | 'X11';
  /** El escritorio ofrece desenfoque a la app. */
  blur: boolean;
}
