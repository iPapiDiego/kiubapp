/** Ajuste «Rendimiento gráfico» (solo Linux). */
export type GraphicsMode = 'automatic' | 'compatible';

export type TitlebarStyle = 'integrated' | 'system';

/** Variante que se aplica una sola vez al volver a abrir la app. */
export type GraphicsTest = 'compatible' | 'cpu';

/** Lo que el backend deja en la página antes de cargarla (solo Linux). */
export interface GraphicsBootstrap {
  windowTransparent: boolean;
  blur: boolean;
  /** La interfaz pinta su propia barra. */
  titlebar: boolean;
  /** `gtk-decoration-layout` del escritorio. */
  buttons: string;
}

declare global {
  interface Window {
    __KIUB_GRAPHICS__?: GraphicsBootstrap;
  }
}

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
  titlebar: TitlebarStyle;
  dmabuf: boolean;
  cpuPainting: boolean;
  /** Identificador de la compilación (commit). */
  build: string;
}
