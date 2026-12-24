#!/usr/bin/env bash
# Instala, actualiza y desinstala KiubApp en Linux x86_64. Es un solo archivo:
#   bash kiubapp.sh install ./archivo    (.deb, .rpm, .pkg.tar.zst o .AppImage) ya descargado
#   bash kiubapp.sh update ./archivo
#   bash kiubapp.sh uninstall [--borrar-datos]
# Avanzado: sin archivo, «install» y «update [--forzar]» descargan con GitHub CLI (gh).
# Antes de cambiar nada dice qué va a hacer y pide confirmación.
set -euo pipefail

REPO="${WA_REPO:-iPapiDiego/kiubapp}"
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
has_rpm() { command -v rpm >/dev/null && { command -v dnf >/dev/null || command -v zypper >/dev/null; }; }
has_pacman() { command -v pacman >/dev/null; }

# Qué paquete le toca a este equipo: deb, rpm, arch o appimage. Lee /etc/os-release sin
# ejecutarlo y exige además que exista el gestor de esa familia.
family() {
  local key value ids='' file="${WA_OS_RELEASE:-/etc/os-release}"
  if [[ -r "$file" ]]; then
    while IFS='=' read -r key value || [[ -n "$key" ]]; do
      if [[ "$key" == ID || "$key" == ID_LIKE ]]; then ids+=" ${value//[\"\']/}"; fi
    done <"$file"
  fi
  case "$ids " in
    *' debian '* | *' ubuntu '*) if has_apt; then echo deb; else echo appimage; fi ;;
    *' fedora '* | *' rhel '* | *suse*) if has_rpm; then echo rpm; else echo appimage; fi ;;
    *' arch '* | *' archlinux '*) if has_pacman; then echo arch; else echo appimage; fi ;;
    *)
      if has_apt; then echo deb
      elif has_rpm; then echo rpm
      elif has_pacman; then echo arch
      else echo appimage
      fi ;;
  esac
}

require_gh() {
  if ! command -v gh >/dev/null; then
    cat >&2 <<'AYUDA'
Falta GitHub CLI («gh»). No hace falta si descargas el instalador con el navegador:
  bash kiubapp.sh install ./WhatsApp_X.Y.Z_amd64.AppImage   (o el .deb)
Para descargar desde este script (avanzado, el repositorio es privado):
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

# Paquete del sistema instalado, como «familia nombre»; vacío si no lo está.
system_package() {
  local package
  if has_apt; then
    package="$(dpkg-query -S /usr/bin/whatsapp-app 2>/dev/null | cut -d: -f1 || true)"
    if [[ -n "$package" ]]; then echo "deb $package"; return 0; fi
  fi
  if command -v rpm >/dev/null && package="$(rpm -qf --qf '%{NAME}' /usr/bin/whatsapp-app 2>/dev/null)"; then
    echo "rpm $package"
  elif has_pacman && package="$(pacman -Qqo /usr/bin/whatsapp-app 2>/dev/null)"; then
    echo "arch $package"
  fi
}

installed_version() {
  local installed package version
  installed="$(system_package)"
  package="${installed#* }"
  case "${installed%% *}" in
    deb) dpkg-query -W -f='${Version}' "$package" ;;
    rpm) rpm -q --qf '%{VERSION}' "$package" ;;
    arch)
      version="$(pacman -Q "$package" | cut -d' ' -f2)"
      printf '%s' "${version%-*}" ;;
    *)
      if [[ -x "$APPIMAGE" && -f "$VERSION_FILE" ]]; then cat "$VERSION_FILE"; fi ;;
  esac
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

# Copia a $WORK un instalador ya descargado y comprueba lo que se pueda de él.
use_local_file() {
  local source="$1" name
  [[ -f "$source" && -r "$source" ]] || die "no se puede leer el archivo: $source"
  name="$(basename "$source")"
  case "$name" in
    *.deb) has_apt || die 'este sistema no usa apt; descarga el AppImage.' ;;
    *.rpm) has_rpm || die 'este sistema no usa dnf ni zypper; descarga el archivo de tu distribución o el AppImage.' ;;
    *.pkg.tar.zst) has_pacman || die 'este sistema no usa pacman; descarga el archivo de tu distribución o el AppImage.' ;;
    *.AppImage) ;;
    *) die 'el archivo debe ser .deb, .rpm, .pkg.tar.zst o .AppImage.' ;;
  esac
  WORK="$(mktemp -d)"
  trap 'rm -rf "$WORK"' EXIT
  DOWNLOADED="$WORK/$name"
  cp "$source" "$DOWNLOADED"
  verify_local "$(dirname "$source")/SHA256SUMS" "$name"
  if [[ "$name" == *.deb ]] && command -v dpkg-deb >/dev/null; then
    [[ "$(dpkg-deb -f "$DOWNLOADED" Package)" == kiub-app ]] || die 'ese .deb no es el paquete de esta app.'
    [[ "$(dpkg-deb -f "$DOWNLOADED" Architecture)" == amd64 ]] || die 'ese .deb no es para x86_64 (amd64).'
  fi
  if [[ "$name" == *.rpm ]]; then
    [[ "$(rpm -qp --qf '%{NAME} %{ARCH}' "$DOWNLOADED")" == 'kiub-app x86_64' ]] ||
      die 'ese .rpm no es el paquete de esta app para x86_64.'
  elif [[ "$name" == *.pkg.tar.zst ]]; then
    [[ "$(pacman -Qp "$DOWNLOADED")" == 'kiubapp '* ]] || die 'ese paquete no es el de esta app.'
  fi
}

# Comprueba el SHA-256 solo si junto al archivo está el SHA256SUMS de la versión.
verify_local() {
  local sums="$1" name="$2"
  if [[ -f "$sums" ]]; then
    awk -v n="$name" '$2 == n || $2 == "*" n' "$sums" >"$WORK/suma"
    if [[ -s "$WORK/suma" ]]; then
      (cd "$WORK" && sha256sum -c suma) || die 'la suma SHA-256 no coincide; no se instala nada.'
      return 0
    fi
  fi
  echo "Aviso: sin SHA256SUMS para $name junto al archivo; no se comprueba su SHA-256."
}

install_deb() {
  chmod 755 "$WORK"
  chmod 644 "$DOWNLOADED"
  echo "Voy a instalar el paquete y sus dependencias con: sudo apt-get install --reinstall $(basename "$DOWNLOADED")"
  echo 'sudo puede pedir tu contraseña.'
  # --reinstall: sin él, apt no hace nada si ya está esa versión (update --forzar).
  sudo apt-get install -y --reinstall "$DOWNLOADED"
}

install_rpm() {
  local version
  chmod 755 "$WORK"
  chmod 644 "$DOWNLOADED"
  echo "Voy a instalar el paquete y sus dependencias: $(basename "$DOWNLOADED")"
  echo 'sudo puede pedir tu contraseña.'
  if command -v dnf >/dev/null; then
    version="$(rpm -qp --qf '%{VERSION}' "$DOWNLOADED")"
    # «install» no hace nada si ya está esa versión.
    if [[ "$(rpm -q --qf '%{VERSION}' kiub-app 2>/dev/null || true)" == "$version" ]]; then
      sudo dnf reinstall -y "$DOWNLOADED"
    else
      sudo dnf install -y "$DOWNLOADED"
    fi
  else
    # El paquete no está firmado; su SHA-256 se comprueba arriba.
    sudo zypper --non-interactive install --force --allow-unsigned-rpm "$DOWNLOADED"
  fi
}

install_arch() {
  # Con --noconfirm pacman responde «No» a quitar el paquete en conflicto y aborta.
  # --ask=4 invierte solo esa pregunta (ALPM_QUESTION_CONFLICT_PKG), en la misma transacción.
  local ask=()
  if [[ "$(pacman -Qq whatsapp-app-nativo 2>/dev/null || true)" == whatsapp-app-nativo ]]; then
    ask=(--ask=4)
    echo 'El paquete antiguo whatsapp-app-nativo se quitará y lo sustituye kiubapp. Tus datos se conservan.'
  fi
  chmod 755 "$WORK"
  chmod 644 "$DOWNLOADED"
  echo "Voy a instalar el paquete y sus dependencias con: sudo pacman -U $(basename "$DOWNLOADED")"
  echo 'sudo puede pedir tu contraseña. Si faltan dependencias, actualiza antes el sistema (sudo pacman -Syu).'
  sudo pacman -U --noconfirm ${ask[@]+"${ask[@]}"} "$DOWNLOADED"
}

install_appimage() {
  local version="$1" icon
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
Name=KiubApp
Comment=Cliente de escritorio no oficial para WhatsApp
Exec="$APPIMAGE"
Icon=$ICON_FILE
Terminal=false
Categories=Network;InstantMessaging;
StartupWMClass=whatsapp-app
ENTRADA
  printf '%s\n' "$version" >"$VERSION_FILE"
  command -v update-desktop-database >/dev/null && update-desktop-database "$(dirname "$DESKTOP_FILE")" || true
  if ! { ldconfig -p 2>/dev/null || /sbin/ldconfig -p 2>/dev/null; } | grep -q 'libfuse\.so\.2'; then
    echo 'Aviso: no se encontró FUSE 2 (libfuse.so.2). Si la app no abre, instala el paquete fuse2 o libfuse2.'
  fi
}

done_message() {
  echo "KiubApp${1:+ $1} instalado: búscalo en el menú de aplicaciones."
  echo 'Si estaba abierto, ciérralo del todo y vuelve a abrirlo.'
}

install_tag() {
  case "$(family)" in
    deb) download_verified "$1" '*_amd64.deb'; install_deb ;;
    rpm) download_verified "$1" '*.x86_64.rpm'; install_rpm ;;
    arch) download_verified "$1" '*-x86_64.pkg.tar.zst'; install_arch ;;
    *) download_verified "$1" '*_amd64.AppImage'; install_appimage "${1#v}" ;;
  esac
  done_message "${1#v}"
}

# Instala un paquete o un AppImage que ya está en el equipo, sin gh ni conexión.
install_file() {
  local name version=''
  use_local_file "$1"
  name="$(basename "$DOWNLOADED")"
  [[ "$name" =~ [_-]([0-9]+\.[0-9]+\.[0-9]+)[_-] ]] && version="${BASH_REMATCH[1]}"
  if [[ "$name" == *.deb ]]; then
    echo "Voy a instalar $name con apt."
    confirm
    install_deb
  elif [[ "$name" == *.rpm ]]; then
    echo "Voy a instalar $name con el gestor de paquetes del sistema."
    confirm
    install_rpm
  elif [[ "$name" == *.pkg.tar.zst ]]; then
    echo "Voy a instalar $name con pacman."
    confirm
    install_arch
  else
    echo "Voy a instalar $name sin root: se copia a $APPIMAGE, se ejecuta solo para"
    echo "extraer el icono y se añade al menú de aplicaciones."
    confirm
    install_appimage "${version:-desconocida}"
  fi
  done_message "$version"
}

confirm() {
  local answer
  read -r -p '¿Continuar? [s/N] ' answer || answer=''
  [[ "$answer" == s || "$answer" == S ]] || die 'cancelado; no se ha cambiado nada.'
}

# Explica lo que hará la instalación de una versión y pide confirmación.
plan_install() {
  echo "Voy a descargar KiubApp ${1#v} de $REPO y comprobar su SHA-256."
  case "$(family)" in
    deb) echo 'Después: sudo apt-get install del paquete .deb y sus dependencias (pedirá tu contraseña).' ;;
    rpm) echo 'Después: instalar el paquete .rpm y sus dependencias con sudo dnf o zypper (pedirá tu contraseña).' ;;
    arch) echo 'Después: sudo pacman -U del paquete y sus dependencias (pedirá tu contraseña).' ;;
    *)
      echo "Después, sin root: copiar el AppImage a $APPIMAGE, ejecutarlo solo para extraer el icono"
      echo "y crear la entrada de escritorio en $DATA_HOME." ;;
  esac
  confirm
}

cmd_install() {
  local tag
  if [[ -n "${1:-}" ]]; then
    install_file "$1"
    return 0
  fi
  require_gh
  tag="$(latest_tag)"
  plan_install "$tag"
  install_tag "$tag"
}

cmd_update() {
  local current tag
  if [[ -n "${1:-}" && "${1:-}" != --forzar ]]; then
    [[ -n "$(installed_version)" ]] || die 'KiubApp no está instalado. Usa: bash kiubapp.sh install ./archivo'
    install_file "$1"
    return 0
  fi
  require_gh
  current="$(installed_version)"
  [[ -n "$current" ]] || die 'KiubApp no está instalado. Usa: bash kiubapp.sh install'
  tag="$(latest_tag)"
  if [[ "$current" == "${tag#v}" && "${1:-}" != --forzar ]]; then
    echo "Ya tienes la última versión ($current)."
    return 0
  fi
  echo "Versión instalada: $current."
  plan_install "$tag"
  install_tag "$tag"
}

# Quita la entrada que escribe la app al personalizar nombre o icono, solo si lleva su marca,
# y devuelve la copia que hubiera antes.
remove_custom_entry() {
  local entry="$DATA_HOME/applications/KiubApp.desktop"
  [[ -f "$entry" ]] && grep -qx 'X-KiubApp-Custom=true' "$entry" || return 0
  if [[ -f "$entry.original" ]]; then mv -f "$entry.original" "$entry"
  else rm -f "$entry"
  fi
}

cmd_uninstall() {
  local installed package kind answer delete_data=no remove=()
  local dirs=(
    "$DATA_HOME/$APP_ID"
    "${XDG_CACHE_HOME:-$HOME/.cache}/$APP_ID"
    "${XDG_CONFIG_HOME:-$HOME/.config}/$APP_ID"
  )
  installed="$(system_package)"
  kind="${installed%% *}"
  package="${installed#* }"
  case "$kind" in
    deb) remove=(apt-get remove -y "$package") ;;
    rpm)
      if command -v dnf >/dev/null; then remove=(dnf remove -y "$package")
      else remove=(zypper --non-interactive remove "$package")
      fi ;;
    arch) remove=(pacman -R --noconfirm "$package") ;;
  esac
  echo 'Voy a desinstalar KiubApp.'
  if [[ -n "$installed" ]]; then
    echo "Ejecutaré: sudo ${remove[*]} (puede pedir tu contraseña)."
  fi
  echo "Borraré, si existen: $APPIMAGE, $DESKTOP_FILE y $ICON_FILE"
  echo 'Si personalizaste el nombre o el icono, también esa entrada de menú.'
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
  if [[ -n "$installed" ]]; then sudo "${remove[@]}"; fi
  rm -f "$APPIMAGE" "$DESKTOP_FILE" "$ICON_FILE" "$VERSION_FILE"
  remove_custom_entry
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
  local usage='uso: bash kiubapp.sh install [archivo] | update [archivo|--forzar] | uninstall [--borrar-datos]'
  local command="${1:-}" argument="${2:-}"
  [[ $# -le 2 ]] || die "$usage"
  case "$command" in
    install)
      [[ "$argument" != -* ]] || die "$usage"
      require_linux; cmd_install "$argument" ;;
    update)
      [[ "$argument" != -* || "$argument" == --forzar ]] || die "$usage"
      require_linux; cmd_update "$argument" ;;
    uninstall)
      [[ -z "$argument" || "$argument" == --borrar-datos ]] || die "$usage"
      require_linux; cmd_uninstall "$argument" ;;
    *) die "$usage" ;;
  esac
}

main "$@"
