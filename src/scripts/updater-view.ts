/**
 * Qué muestra Ajustes > Acerca de > Actualizaciones en cada estado. Solo decide
 * textos y visibilidad: firma y bloqueo los sigue exigiendo Rust.
 */
import type { UpdaterInstallKind, UpdaterPhase, UpdaterStatus } from '../types';

export interface UpdaterView {
  check: { visible: boolean; label: string; disabled: boolean; action: 'check' | 'configure' };
  install: { visible: boolean; label: string };
  release: { visible: boolean; label: string };
  /** Sustituye al texto de la fase cuando esta no explica qué pasa. */
  phaseText: string | null;
  showLastCheck: boolean;
  showStartup: boolean;
  startupHint: string;
  showDevNotice: boolean;
  showDebNotice: boolean;
  /** Instalación automática: solo donde la app puede sustituirse a sí misma. */
  auto: { visible: boolean; checked: boolean; disabled: boolean; hint: string };
  /** Por qué no se instaló sola; el botón manual sigue disponible. */
  autoNotice: string | null;
  /** El permiso es opcional: solo se ofrece si ya hay uno o si hace falta. */
  showToken: boolean;
  /** Tras pedir el permiso, buscar de nuevo (el repositorio puede haberse hecho público). */
  showRecheck: boolean;
  /** Aviso discreto: el permiso guardado no sirvió y se consultó sin él. */
  tokenNotice: string | null;
}

const STARTUP_HINT =
  'Busca 30 s después de abrir la app, cada 24 h mientras siga abierta y, si ya toca, al volver de suspensión o desbloquear.';

const AUTO_HINT =
  'Descarga, comprueba la firma e instala por detrás. Nunca reinicia sola: pulsa «Reiniciar para actualizar» cuando quieras.';
const AUTO_NEEDS_SEARCH = 'Para usarlo, activa «Buscar al iniciar».';
const TOKEN_PROBLEMS = [
  'updater_no_token',
  'updater_unauthorized',
  'updater_forbidden',
  'updater_keyring',
];
const TOKEN_IGNORED =
  'El permiso de GitHub guardado no funciona (puede haber caducado); se ha consultado sin él.';

/** Sin permiso y con el repositorio privado (o sin versiones publicadas). */
function needsToken(status: UpdaterStatus): boolean {
  return !status.hasToken && status.error?.code === 'updater_no_token';
}

const AUTO_HIDDEN = { visible: false, checked: false, disabled: true, hint: AUTO_HINT };

const AUTO_BLOCKED: Record<string, string> = {
  updater_not_writable:
    'No se puede instalar sola: la carpeta de la app no permite escribir. Usa «Descargar e instalar».',
  updater_no_space:
    'No se instaló sola: falta espacio en disco. Libera espacio y usa «Descargar e instalar».',
};

const BUSY_LABELS: Partial<Record<UpdaterPhase, string>> = {
  checking: 'Buscando actualizaciones…',
  downloading: 'Descargando actualización…',
  verifying: 'Comprobando la firma…',
  installing: 'Instalando actualización…',
  restarting: 'Reiniciando…',
};

const UNCONFIGURED_TEXT =
  'Esta versión no se actualiza sola. Descarga la nueva desde GitHub con tu sesión iniciada.';

const UNCONFIGURED_BY_KIND: Partial<Record<UpdaterInstallKind, string>> = {
  linuxAppImage:
    'Esta AppImage no se actualiza sola. Descarga la nueva desde GitHub con tu sesión iniciada y sustituye la anterior.',
  linuxDeb:
    'Esta instalación no se actualiza sola. Descarga desde GitHub, con tu sesión iniciada, el archivo de tu distribución e instálalo.',
  development:
    'Estás en modo de desarrollo: aquí no se buscan actualizaciones. Las versiones publicadas están en GitHub, con tu sesión iniciada.',
};

export function shouldDisableCheck(status: UpdaterStatus): boolean {
  return (
    !status.configured ||
    status.phase === 'ready' ||
    BUSY_LABELS[status.phase] !== undefined
  );
}

function unconfiguredView(installKind: UpdaterInstallKind): UpdaterView {
  return {
    check: { visible: false, label: '', disabled: true, action: 'check' },
    install: { visible: false, label: 'Descargar e instalar' },
    release: { visible: true, label: 'Ver versiones en GitHub' },
    phaseText: UNCONFIGURED_BY_KIND[installKind] ?? UNCONFIGURED_TEXT,
    showLastCheck: false,
    showStartup: false,
    startupHint: STARTUP_HINT,
    showDevNotice: false,
    showDebNotice: false,
    auto: AUTO_HIDDEN,
    autoNotice: null,
    showToken: false,
    showRecheck: false,
    tokenNotice: null,
  };
}

function checkView(status: UpdaterStatus): UpdaterView['check'] {
  const visible = status.phase !== 'ready';
  const busy = BUSY_LABELS[status.phase];
  if (!busy && needsToken(status)) {
    return { visible, label: 'Configurar permiso', disabled: false, action: 'configure' };
  }
  const label = busy ?? 'Buscar actualizaciones';
  return { visible, label, disabled: shouldDisableCheck(status), action: 'check' };
}

function autoView(status: UpdaterStatus): UpdaterView['auto'] {
  if (status.installKind !== 'macosApp' && status.installKind !== 'linuxAppImage') {
    return AUTO_HIDDEN;
  }
  const search = status.checkOnStartup;
  return {
    visible: true,
    checked: search && (status.autoUpdate ?? true),
    disabled: !search,
    hint: search ? AUTO_HINT : `${AUTO_HINT} ${AUTO_NEEDS_SEARCH}`,
  };
}

export function updaterView(status: UpdaterStatus): UpdaterView {
  if (!status.configured) return unconfiguredView(status.installKind);
  const deb = status.installKind === 'linuxDeb';
  const packageAvailable = deb && status.canInstall && !!status.packageFamily;
  return {
    check: checkView(status),
    install: {
      visible: !!status.update && status.phase === 'available' && status.canInstall,
      label: deb ? 'Actualizar' : 'Descargar e instalar',
    },
    release: { visible: deb && (!packageAvailable || status.phase === 'error') && !['downloading', 'verifying', 'installing', 'ready'].includes(status.phase), label: 'Descargar la nueva versión' },
    phaseText: null,
    showLastCheck: true,
    showStartup: true,
    startupHint: STARTUP_HINT,
    showDevNotice: status.installKind === 'development',
    showDebNotice: deb && !packageAvailable,
    auto: autoView(status),
    autoNotice:
      status.phase === 'available' ? (AUTO_BLOCKED[status.autoBlocked ?? ''] ?? null) : null,
    showToken: status.hasToken || TOKEN_PROBLEMS.includes(status.error?.code ?? ''),
    showRecheck: needsToken(status),
    tokenNotice: status.tokenIgnored ? TOKEN_IGNORED : null,
  };
}
