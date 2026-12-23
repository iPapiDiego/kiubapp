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
  configured: boolean;
  installKind: UpdaterInstallKind;
  canInstall: boolean;
  manualCommand: string | null;
  checkOnStartup: boolean;
  lastCheckedAt: number | null;
  phase: UpdaterPhase;
  update: UpdaterUpdateInfo | null;
  progress: UpdaterProgress | null;
  error: UpdaterErrorInfo | null;
}
