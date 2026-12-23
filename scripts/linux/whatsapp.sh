#!/usr/bin/env bash
# Instala, actualiza y desinstala WhatsApp en Linux x86_64. Es un solo archivo:
#   bash whatsapp.sh install
#   bash whatsapp.sh update [--forzar]
#   bash whatsapp.sh uninstall [--borrar-datos]
# Antes de cambiar nada dice qué va a hacer y pide confirmación.
set -euo pipefail

REPO="${WA_REPO:-iPapiDiego/whatsapp-app}"
APP_ID='com.whatsapp-app.desktop'
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
APPIMAGE="$HOME/.local/bin/whatsapp-app.AppImage"
DESKTOP_FILE="$DATA_HOME/applications/whatsapp-app.desktop"
ICON_FILE="$DATA_HOME/icons/hicolor/512x512/apps/whatsapp-app.png"
VERSION_FILE="$DATA_HOME/whatsapp-app-installer/version"
WORK=''

die() { echo "Error: $*" >&2; exit 1; }

require_linux() {
  [[ "$(uname -s)" == Linux ]] || die 'este script es solo para Linux.'
  [[ "$(uname -m)" == x86_64 ]] || die "solo hay instaladores para x86_64 (este equipo es $(uname -m))."
}

has_apt() { command -v apt-get >/dev/null && command -v dpkg-query >/dev/null; }

require_gh() {
  if ! command -v gh >/dev/null; then
    cat >&2 <<'AYUDA'
Falta GitHub CLI («gh»); hace falta porque el repositorio es privado.
  Instalación: https://github.com/cli/cli/blob/trunk/docs/install_linux.md
  Después: gh auth login
AYUDA
    exit 1
  fi
  gh auth status >/dev/null 2>&1 || die 'no hay sesión en GitHub. Ejecuta: gh auth login'
}

latest_tag() {
  gh release view --repo "$REPO" --json tagName --jq .tagName ||
    die 'no se encontró ninguna versión publicada (los borradores no cuentan).'
}

# Nombre del paquete .deb instalado; vacío si no lo está.
deb_package() {
  has_apt || return 0
  dpkg-query -S /usr/bin/whatsapp-app 2>/dev/null | cut -d: -f1 || true
}

installed_version() {
  local package
  package="$(deb_package)"
  if [[ -n "$package" ]]; then
    dpkg-query -W -f='${Version}' "$package"
  elif [[ -x "$APPIMAGE" && -f "$VERSION_FILE" ]]; then
    cat "$VERSION_FILE"
  fi
}

# Descarga en $WORK el archivo que cumple el patrón y comprueba su SHA-256.
download_verified() {
  local tag="$1" pattern="$2" file name
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT
  gh release download "$tag" --repo "$REPO" --dir "$WORK" --pattern "$pattern" --pattern SHA256SUMS
  file="$(find "$WORK" -maxdepth 1 -type f -name "$pattern" | head -n 1)"
  [[ -n "$file" && -f "$WORK/SHA256SUMS" ]] || die 'la versión no trae el instalador o SHA256SUMS.'
  name="$(basename "$file")"
  awk -v n="$name" '$2 == n || $2 == "*" n' "$WORK/SHA256SUMS" >"$WORK/suma"
  [[ -s "$WORK/suma" ]] || die "SHA256SUMS no incluye $name."
  (cd "$WORK" && sha256sum -c suma) || die 'la suma SHA-256 no coincide; no se instala nada.'
  DOWNLOADED="$file"
}

install_deb() {
  local tag="$1"
  download_verified "$tag" '*_amd64.deb'
  chmod 755 "$WORK"
  chmod 644 "$DOWNLOADED"
  echo "Voy a instalar el paquete y sus dependencias con: sudo apt-get install --reinstall $(basename "$DOWNLOADED")"
  echo 'sudo puede pedir tu contraseña.'
  # --reinstall: sin él, apt no hace nada si ya está esa versión (update --forzar).
  sudo apt-get install -y --reinstall "$DOWNLOADED"
}

install_appimage() {
  local tag="$1" icon
  download_verified "$tag" '*_amd64.AppImage'
  echo "Voy a instalar en $APPIMAGE, con entrada de escritorio e icono en $DATA_HOME (sin root)."
  mkdir -p "$(dirname "$APPIMAGE")" "$(dirname "$DESKTOP_FILE")" "$(dirname "$ICON_FILE")" "$(dirname "$VERSION_FILE")"
  chmod 755 "$DOWNLOADED"
  (cd "$WORK" && "$DOWNLOADED" --appimage-extract >/dev/null)
  icon="$(find "$WORK/squashfs-root/usr/share/icons" -name '*.png' -path '*512x512*' 2>/dev/null | head -n 1 || true)"
  cp "${icon:-$WORK/squashfs-root/.DirIcon}" "$ICON_FILE"
  cp "$DOWNLOADED" "$APPIMAGE.nuevo"
  mv -f "$APPIMAGE.nuevo" "$APPIMAGE"
  cat >"$DESKTOP_FILE" <<ENTRADA
[Desktop Entry]
Type=Application
Name=WhatsApp
Comment=Cliente de escritorio de WhatsApp
Exec="$APPIMAGE"
Icon=$ICON_FILE
Terminal=false
Categories=Network;InstantMessaging;
StartupWMClass=whatsapp-app
ENTRADA
  printf '%s\n' "${tag#v}" >"$VERSION_FILE"
  command -v update-desktop-database >/dev/null && update-desktop-database "$(dirname "$DESKTOP_FILE")" || true
  if ! { ldconfig -p 2>/dev/null || /sbin/ldconfig -p 2>/dev/null; } | grep -q 'libfuse\.so\.2'; then
    echo 'Aviso: no se encontró FUSE 2 (libfuse.so.2). Si la app no abre, instala el paquete fuse2 o libfuse2.'
  fi
}

install_tag() {
  if has_apt; then install_deb "$1"; else install_appimage "$1"; fi
  echo "WhatsApp ${1#v} instalado. Si estaba abierto, ciérralo del todo y vuelve a abrirlo."
}

confirm() {
  local answer
  read -r -p '¿Continuar? [s/N] ' answer || answer=''
  [[ "$answer" == s || "$answer" == S ]] || die 'cancelado; no se ha cambiado nada.'
}

# Explica lo que hará la instalación de una versión y pide confirmación.
plan_install() {
  echo "Voy a descargar WhatsApp ${1#v} de $REPO y comprobar su SHA-256."
  if has_apt; then
    echo 'Después: sudo apt-get install del paquete .deb y sus dependencias (pedirá tu contraseña).'
  else
    echo "Después, sin root: copiar el AppImage a $APPIMAGE, ejecutarlo solo para extraer el icono"
    echo "y crear la entrada de escritorio en $DATA_HOME."
  fi
  confirm
}

cmd_install() {
  local tag
  require_gh
  tag="$(latest_tag)"
  plan_install "$tag"
  install_tag "$tag"
}

cmd_update() {
  local current tag
  require_gh
  current="$(installed_version)"
  [[ -n "$current" ]] || die 'WhatsApp no está instalado. Usa: bash whatsapp.sh install'
  tag="$(latest_tag)"
  if [[ "$current" == "${tag#v}" && "${1:-}" != --forzar ]]; then
    echo "Ya tienes la última versión ($current)."
    return 0
  fi
  echo "Versión instalada: $current."
  plan_install "$tag"
  install_tag "$tag"
}

cmd_uninstall() {
  local package answer delete_data=no
  local dirs=(
    "$DATA_HOME/$APP_ID"
    "${XDG_CACHE_HOME:-$HOME/.cache}/$APP_ID"
    "${XDG_CONFIG_HOME:-$HOME/.config}/$APP_ID"
  )
  package="$(deb_package)"
  echo 'Voy a desinstalar WhatsApp.'
  if [[ -n "$package" ]]; then
    echo "Ejecutaré: sudo apt-get remove $package (puede pedir tu contraseña)."
  fi
  echo "Borraré, si existen: $APPIMAGE, $DESKTOP_FILE y $ICON_FILE"
  if [[ "${1:-}" == --borrar-datos ]]; then
    echo 'También se borrarán la sesión, los mensajes y la caché. No se puede deshacer:'
    printf '  %s\n' "${dirs[@]}"
    read -r -p 'Escribe BORRAR para confirmar: ' answer || answer=''
    [[ "$answer" == BORRAR ]] || die 'cancelado; no se ha quitado nada.'
    delete_data=yes
  else
    echo 'Tus datos se conservan.'
    confirm
  fi
  if [[ -n "$package" ]]; then sudo apt-get remove -y "$package"; fi
  rm -f "$APPIMAGE" "$DESKTOP_FILE" "$ICON_FILE" "$VERSION_FILE"
  rmdir "$(dirname "$VERSION_FILE")" 2>/dev/null || true
  if [[ "$delete_data" == yes ]]; then
    rm -rf -- "${dirs[@]}"
    echo 'App y datos borrados. Las entradas del llavero del sistema, si las hay, se quitan desde tu gestor de claves.'
  else
    echo 'App desinstalada. Tus datos se conservan.'
  fi
}

# Todo pasa por main: una descarga cortada no llega a ejecutar nada a medias.
main() {
  local usage='uso: bash whatsapp.sh install | update [--forzar] | uninstall [--borrar-datos]'
  case "${1:-} ${2:-}" in
    'install ') require_linux; cmd_install ;;
    'update ' | 'update --forzar') require_linux; cmd_update "${2:-}" ;;
    'uninstall ' | 'uninstall --borrar-datos') require_linux; cmd_uninstall "${2:-}" ;;
    *) die "$usage" ;;
  esac
}

main "$@"
