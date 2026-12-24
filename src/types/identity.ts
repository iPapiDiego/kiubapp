/** Nombre e icono visibles de la aplicación; sin rutas. */
export interface AppIdentity {
  name: string;
  defaultName: string;
  /** Id de un icono incluido (`default`, `dark`, `light`) o `custom`. */
  icon: string;
  /** Bytes del PNG elegido por el usuario. */
  customIcon: number[] | null;
  customized: boolean;
}
