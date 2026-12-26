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
  /** Por qué se abrió en modo seguro; vacío si no. */
  safeMode: '' | 'manual' | 'auto';
  /** `false` quita `contain` de las filas (variante de diagnóstico). */
  contain: boolean;
  /** Prueba de pintado de CI. */
  paintTest: boolean;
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
  /** Siempre `Wayland`: Linux no arranca sin sesión Wayland. */
  session: 'Wayland';
  desktop: string;
  /** WebKit compone con la GPU (lo dice el motor). */
  accelerated: boolean;
  /** Variables gráficas del entorno: nombre y, solo si es 0 o 1, el valor. */
  environment: string[];
  nvidia: boolean;
  webkitVersion: string;
  appImage: boolean;
  /** Backend de GDK: la app solo arranca en Wayland nativo. */
  backend: 'Wayland nativo';
  /** El escritorio ofrece desenfoque a la app. */
  blur: boolean;
  titlebar: TitlebarStyle;
  /** «Ventana transparente» puede encenderse en este equipo. */
  transparencyAvailable: boolean;
  /** Lo guardado, o lo que toca por defecto. */
  transparencyWanted: boolean;
  safeMode: boolean;
  /** WebKit propaga los daños. */
  damage: boolean;
  dmabuf: boolean;
  /** Lo guardado en «Fluidez alta». */
  fluidWanted: boolean;
  /** «Fluidez alta» actúa en esta ejecución. */
  fluidActive: boolean;
  cpuPainting: boolean;
  /** Identificador de la compilación (commit). */
  build: string;
}
