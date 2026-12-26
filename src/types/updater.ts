/** Tipos compartidos del actualizador integrado. */

export type UpdaterInstallKind =
  | 'macosApp'
  | 'linuxAppImage'
  | 'linuxDeb'
  | 'development'
  | 'unsupported';

export type UpdaterPhase =
  | 'idle'
  | 'unconfigured'
  | 'checking'
  | 'upToDate'
  | 'available'
  | 'downloading'
  | 'verifying'
  | 'installing'
  | 'ready'
  | 'error'
  | 'restarting';

export interface UpdaterErrorInfo {
  code: string;
  message: string;
}

export interface UpdaterUpdateInfo {
  version: string;
  notes: string;
  publishedAt: string | null;
}

export interface UpdaterProgress {
  downloaded: number;
  total: number | null;
  percent: number | null;
}

/** Estado no sensible: nunca contiene el token ni URLs. */
export interface UpdaterStatus {
  currentVersion: string;
  hasToken: boolean;
  /** GitHub rechazó el permiso guardado y se consultó sin él. */
  tokenIgnored?: boolean;
  configured: boolean;
  installKind: UpdaterInstallKind;
  packageFamily?: 'deb' | 'rpm' | 'arch' | null;
  canInstall: boolean;
  checkOnStartup: boolean;
  lastCheckedAt: number | null;
  /** Ausente equivale a activada, como en las preferencias antiguas. */
  autoUpdate?: boolean;
  /** Motivo por el que no se instala sola: carpeta sin permiso o sin espacio. */
  autoBlocked?: string | null;
  phase: UpdaterPhase;
  update: UpdaterUpdateInfo | null;
  progress: UpdaterProgress | null;
  error: UpdaterErrorInfo | null;
}
