#!/usr/bin/env bash
# Prueba de arranque. SOLO para un contenedor limpio y desechable: instala y desinstala.
#   docker run --rm --init -v "$PWD:/w:ro" IMAGEN bash /w/scripts/linux/smoke.sh /w/dist [appimage]
# Elige el paquete según la distribución (.deb, .rpm o .pkg.tar.zst); con «appimage», el AppImage.
# Instala, revisa bibliotecas y archivos de menú, abre la app 20 s con un perfil vacío
# en Wayland sin pantalla (weston headless; no vincula ninguna cuenta) con un gnome-keyring
# de prueba desbloqueado, comprueba que sin Secret Service la app sigue viva pero no arranca
# el sidecar ni crea bases, y la desinstala.
set -euo pipefail

die() { echo "FALLO: $*" >&2; exit 1; }
[[ -f /.dockerenv || -f /run/.containerenv ]] || die 'esto solo se ejecuta dentro de un contenedor.'
dist="${1:?uso: smoke.sh carpeta [appimage]}"
mode="${2:-package}"
. /etc/os-release
case " $ID ${ID_LIKE:-} " in
  *' debian '* | *' ubuntu '*) family=deb ;;
  *' fedora '*) family=rpm-dnf ;;
  *suse*) family=rpm-zypper ;;
  *' arch '* | *' archlinux '*) family=arch ;;
  *) die "distribución sin prueba: $ID" ;;
esac

only() {
  local files=("$dist"/$1)
  [[ ${#files[@]} -eq 1 && -f "${files[0]}" ]] || die "se esperaba un único $1 en $dist"
  printf '%s' "${files[0]}"
}

# Primero el paquete y después las herramientas: así no tapan dependencias que falten.
tools() {
  case "$family" in
    deb) apt-get install -y weston dbus procps util-linux gnome-keyring ;;
    rpm-dnf) dnf install -y /usr/bin/weston /usr/bin/dbus-run-session /usr/bin/dbus-send \
      /usr/bin/pgrep /usr/bin/setpriv /usr/bin/gnome-keyring-daemon ;;
    # zypper no resuelve rutas de archivo: aquí van nombres de paquete.
    rpm-zypper) zypper -n install weston dbus-1-daemon dbus-1-tools procps util-linux gnome-keyring ;;
    arch) pacman -S --noconfirm --needed weston dbus procps-ng util-linux gnome-keyring ;;
  esac
}

# Paquete mínimo con el nombre de la 1.0.x y su mismo /usr/bin/whatsapp-app, para probar que
# «kiubapp.sh update» lo sustituye. Se deja instalado.
install_old() {
  local work root
  work="$(mktemp -d)"
  root="$work/root"
  mkdir -p "$root/usr/bin"
  printf '#!/bin/sh\n' >"$root/usr/bin/whatsapp-app"
  chmod 755 "$root/usr/bin/whatsapp-app"
  case "$family" in
    deb)
      mkdir "$root/DEBIAN"
      printf '%s\n' 'Package: whats-app' 'Version: 1.0.1' 'Architecture: amd64' \
        'Maintainer: smoke' 'Description: paquete antiguo de prueba' >"$root/DEBIAN/control"
      dpkg-deb --build --root-owner-group "$root" "$work/old.deb"
      dpkg -i "$work/old.deb" ;;
    rpm-*)
      if [[ "$family" == rpm-dnf ]]; then dnf install -y rpm-build; else zypper -n install rpm-build; fi
      printf '%s\n' 'Name: whats-app' 'Version: 1.0.1' 'Release: 1' 'Summary: antiguo' \
        'License: GPL-3.0-only' 'BuildArch: x86_64' 'AutoReqProv: no' '%description' 'antiguo' \
        '%install' 'mkdir -p %{buildroot}/usr/bin' "cp $root/usr/bin/whatsapp-app %{buildroot}/usr/bin/" \
        '%files' '/usr/bin/whatsapp-app' >"$work/old.spec"
      rpmbuild -bb --define "_topdir $work/rpm" --define 'debug_package %{nil}' "$work/old.spec"
      # Solo el paquete antiguo de mentira: rpm 6 (Fedora) no instala sin firma uno suelto.
      rpm -i --nosignature "$work"/rpm/RPMS/x86_64/whats-app-*.rpm ;;
    arch)
      printf '%s\n' 'pkgname = whatsapp-app-nativo' 'pkgver = 1.0.1-1' 'arch = x86_64' >"$root/.PKGINFO"
      bsdtar --zstd -cf "$work/old.pkg.tar.zst" -C "$root" .PKGINFO usr
      pacman -U --noconfirm "$work/old.pkg.tar.zst" ;;
  esac
}

# Actualiza desde el paquete antiguo con el instalador real y comprueba que ya no está.
upgrade_from_old() {
  local file="$1" old=whats-app fake
  [[ "$family" == arch ]] && old=whatsapp-app-nativo
  install_old
  # El contenedor ya es root y no trae sudo.
  fake="$(mktemp -d)"
  printf '#!/bin/sh\nexec "$@"\n' >"$fake/sudo"
  chmod 755 "$fake/sudo"
  printf 's\n' | PATH="$fake:$PATH" bash "$(dirname "${BASH_SOURCE[0]}")/kiubapp.sh" update "$file"
  case "$family" in
    deb) [[ "$(dpkg-query -W -f='${db:Status-Status}' "$old" 2>/dev/null || true)" != installed ]] ;;
    rpm-*) ! rpm -q "$old" >/dev/null ;;
    arch) [[ "$(pacman -Qq "$old" 2>/dev/null || true)" != "$old" ]] ;;
  esac || die "sigue instalado $old tras actualizar"
}

# Construye sin instalar un paquete mínimo de prueba (mismo patrón que install_old):
# build_test_pkg <familia> <nombre> <versión> <destino> [dependencia] [con_ayudante]
build_test_pkg() {
  local fam="$1" name="$2" version="$3" dest="$4" depends="${5:-}" with_helper="${6:-}"
  local work root helper=/usr/lib/kiubapp/kiubapp-update-helper
  work="$(mktemp -d)"
  root="$work/root"
  mkdir -p "$root/usr/bin"
  printf '#!/bin/sh\n' >"$root/usr/bin/whatsapp-app"
  chmod 755 "$root/usr/bin/whatsapp-app"
  if [[ "$with_helper" == si ]]; then
    mkdir -p "$root/usr/lib/kiubapp"
    cp "$helper" "$root/usr/lib/kiubapp/kiubapp-update-helper"
    chmod 755 "$root/usr/lib/kiubapp/kiubapp-update-helper"
  fi
  case "$fam" in
    deb)
      mkdir "$root/DEBIAN"
      {
        printf '%s\n' "Package: $name" "Version: $version" 'Architecture: amd64' \
          'Maintainer: smoke' 'Description: paquete mínimo de prueba'
        [[ -z "$depends" ]] || printf 'Depends: %s\n' "$depends"
      } >"$root/DEBIAN/control"
      dpkg-deb --build --root-owner-group "$root" "$dest" >/dev/null ;;
    rpm-*)
      if ! command -v rpmbuild >/dev/null 2>&1; then
        case "$fam" in
          rpm-dnf) dnf install -y rpm-build >/dev/null ;;
          rpm-zypper) zypper -n install rpm-build >/dev/null ;;
        esac
      fi
      {
        printf '%s\n' "Name: $name" "Version: $version" 'Release: 1' 'Summary: prueba' \
          'License: GPL-3.0-only' 'BuildArch: x86_64' 'AutoReqProv: no'
        [[ -z "$depends" ]] || printf 'Requires: %s\n' "$depends"
        printf '%s\n' '%description' 'prueba' '%install' 'mkdir -p %{buildroot}/usr/bin %{buildroot}/usr/lib/kiubapp' \
          "install -m 755 $root/usr/bin/whatsapp-app %{buildroot}/usr/bin/whatsapp-app"
        [[ "$with_helper" != si ]] ||
          printf '%s\n' "install -m 755 $root/usr/lib/kiubapp/kiubapp-update-helper %{buildroot}/usr/lib/kiubapp/kiubapp-update-helper"
        printf '%s\n' '%files' '/usr/bin/whatsapp-app'
        [[ "$with_helper" != si ]] || printf '%s\n' '/usr/lib/kiubapp/kiubapp-update-helper'
      } >"$work/pkg.spec"
      rpmbuild -bb --define "_topdir $work/rpm" --define 'debug_package %{nil}' "$work/pkg.spec" >/dev/null
      cp "$work"/rpm/RPMS/x86_64/*.rpm "$dest" ;;
    arch)
      {
        printf '%s\n' "pkgname = $name" "pkgver = $version-1" 'pkgdesc = prueba' 'arch = x86_64' \
          'size = 1' 'builddate = 1'
        [[ -z "$depends" ]] || printf 'depend = %s\n' "$depends"
      } >"$root/.PKGINFO"
      bsdtar --zstd -cf "$dest" -C "$root" .PKGINFO usr ;;
  esac
  rm -rf "$work"
}

package_version() {
  case "$family" in
    deb) dpkg-query -W -f='${Version}' kiub-app ;;
    rpm-*) rpm -q --qf '%{VERSION}-%{RELEASE}' kiub-app ;;
    arch) pacman -Q kiubapp | cut -d' ' -f2 ;;
  esac
}

# Prueba el ayudante instalado con los gestores reales. Sin pkexec: no hay sesión
# gráfica; el diálogo de polkit al pulsar Actualizar se prueba a mano.
test_installed_helper() {
  local helper=/usr/lib/kiubapp/kiubapp-update-helper
  local code package_name ext pattern dir_mode helper_code work marker uid gid
  local new_pkg new_sum other_pkg old_pkg dep_pkg new_version old_version file
  local check_dirs=()
  [[ -f "$helper" && ! -L "$helper" && -x "$helper" ]] || die "falta el ayudante instalado: $helper"
  [[ "$(stat -c '%u' "$helper")" == 0 ]] || die 'el ayudante no es de root'
  [[ "$(stat -c '%a' "$helper")" == 755 ]] || die "el ayudante no tiene permisos 755: $(stat -c '%a' "$helper")"
  [[ "$(stat -c '%u' "$(dirname "$helper")")" == 0 ]] || die 'la carpeta del ayudante no es de root'
  dir_mode="$(stat -c '%a' "$(dirname "$helper")")"
  (( (8#$dir_mode & 0022) == 0 )) || die "la carpeta del ayudante es escribible por otros: $dir_mode"
  case "$family" in
    deb) code=deb; package_name=kiub-app; ext=deb; pattern='*.deb'
      check_dirs=(/var/cache/apt /var/lib/dpkg) ;;
    rpm-dnf) code=rpm; package_name=kiub-app; ext=rpm; pattern='*.rpm'
      check_dirs=(/var/cache/dnf /var/lib/rpm /var/lib/dnf) ;;
    rpm-zypper) code=rpm; package_name=kiub-app; ext=rpm; pattern='*.rpm'
      check_dirs=(/var/cache/zypp /var/cache/zypper /var/lib/rpm) ;;
    arch) code=arch; package_name=kiubapp; ext=pkg.tar.zst; pattern='*.pkg.tar.zst'
      check_dirs=(/var/cache/pacman /var/lib/pacman) ;;
  esac
  new_pkg="$(only "$pattern")"
  new_pkg="$(cd "$(dirname "$new_pkg")" && pwd -P)/$(basename "$new_pkg")"
  new_sum="$(sha256sum "$new_pkg" | cut -c1-64)"
  new_version="$(package_version)"
  work="$(mktemp -d)"
  marker="$work/cache-marker"
  touch "$marker"
  run_helper() {
    helper_code=0
    "$helper" "$@" >"$work/helper.log" 2>&1 || helper_code=$?
  }

  run_helper "$code" "$new_pkg" "$(printf '%064d' 0)"
  [[ "$helper_code" == 3 ]] || die "suma incorrecta: esperado 3, salió $helper_code"
  [[ "$(package_version)" == "$new_version" ]] || die 'la suma incorrecta cambió la versión instalada'

  ln -s "$new_pkg" "$work/enlace.$ext"
  run_helper "$code" "$work/enlace.$ext" "$new_sum"
  [[ "$helper_code" == 2 ]] || die "enlace simbólico: esperado 2, salió $helper_code"
  ln -s "$(dirname "$new_pkg")" "$work/carpeta-enlazada"
  run_helper "$code" "$work/carpeta-enlazada/$(basename "$new_pkg")" "$new_sum"
  [[ "$helper_code" == 2 ]] || die "carpeta enlazada: esperado 2, salió $helper_code"
  run_helper paquete-raro "$new_pkg" "$new_sum"
  [[ "$helper_code" == 2 ]] || die "familia inválida: esperado 2, salió $helper_code"
  [[ "$(package_version)" == "$new_version" ]] || die 'una entrada inválida cambió la versión instalada'

  other_pkg="$work/otro.$ext"
  build_test_pkg "$family" kiub-otro 9.9.9 "$other_pkg"
  run_helper "$code" "$other_pkg" "$(sha256sum "$other_pkg" | cut -c1-64)"
  [[ "$helper_code" == 4 ]] || die "paquete con otro nombre: esperado 4, salió $helper_code"
  [[ "$(package_version)" == "$new_version" ]] || die 'el paquete con otro nombre cambió la versión'

  old_pkg="$work/anterior.$ext"
  build_test_pkg "$family" "$package_name" 0.0.1 "$old_pkg" '' si
  case "$family" in
    deb) dpkg -i "$old_pkg" >/dev/null ;;
    rpm-*) rpm -U --oldpackage --nosignature "$old_pkg" >/dev/null ;;
    arch) pacman -U --noconfirm "$old_pkg" >/dev/null ;;
  esac
  old_version="$(package_version)"
  [[ "$old_version" != "$new_version" ]] || die "la versión anterior no se instaló ($old_version)"
  [[ -x "$helper" ]] || die 'la versión anterior no dejó el ayudante instalado'
  touch "$marker"
  run_helper "$code" "$new_pkg" "$new_sum"
  [[ "$helper_code" == 0 ]] || { cat "$work/helper.log" >&2; die "actualización real: esperado 0, salió $helper_code"; }
  [[ "$(package_version)" == "$new_version" ]] || die "actualización real dejó $(package_version), se esperaba $new_version"
  [[ -x /usr/bin/whatsapp-app ]] || die 'la actualización real dejó sin /usr/bin/whatsapp-app'

  dep_pkg="$work/dependencia.$ext"
  build_test_pkg "$family" "$package_name" 999.999.999 "$dep_pkg" kiubapp-dependencia-inexistente
  run_helper "$code" "$dep_pkg" "$(sha256sum "$dep_pkg" | cut -c1-64)"
  [[ "$helper_code" == 11 ]] || { cat "$work/helper.log" >&2; die "dependencia imposible: esperado 11, salió $helper_code"; }
  [[ "$(package_version)" == "$new_version" ]] || die 'la dependencia imposible cambió la versión instalada'

  if compgen -G '/var/tmp/kiubapp-update.*' >/dev/null; then
    die "quedan restos en /var/tmp: $(compgen -G '/var/tmp/kiubapp-update.*' | tr '\n' ' ')"
  fi
  uid="$(id -u nobody)"
  gid="$(id -g nobody)"
  while IFS= read -r -d '' file; do
    setpriv --reuid="$uid" --regid="$gid" --clear-groups test -r "$file" ||
      die "caché del gestor no legible por un usuario normal: $file"
  done < <(find "${check_dirs[@]}" -type f -newer "$marker" ! -iname '*lock*' ! -name '*.pid' -print0 2>/dev/null)
  rm -rf "$work"
}

# Sin errores de ldd ni bibliotecas sin resolver.
check_libs() {
  local out
  out="$(ldd "$1")" || die "ldd falló en $1"
  printf '%s\n' "$out"
  if grep -q 'not found' <<<"$out"; then die "faltan bibliotecas para $1"; fi
}

case "$family" in
  deb) export DEBIAN_FRONTEND=noninteractive; apt-get update ;;
  rpm-zypper) zypper -n --gpg-auto-import-keys refresh ;;
  arch) pacman -Syu --noconfirm ;;
esac

if [[ "$mode" == appimage ]]; then
  [[ "$family" == deb ]] || die 'el AppImage solo se prueba en Debian o Ubuntu.'
  # Bibliotecas que un escritorio ya trae y el AppImage no incluye a propósito.
  apt-get install -y --no-install-recommends libegl1 libgl1 libgbm1 libfontconfig1 libharfbuzz0b \
    libfribidi0 libasound2 libx11-6 libx11-xcb1 libgpg-error0 libthai0 libwayland-client0 libcom-err2 \
    shared-mime-info
  tools
  cp "$(only '*.AppImage')" /tmp/app.AppImage
  chmod 755 /tmp/app.AppImage
  (cd /tmp && ./app.AppImage --appimage-extract >/dev/null)
  root=/tmp/squashfs-root
  LD_LIBRARY_PATH="$root/usr/lib:$root/usr/lib/x86_64-linux-gnu" check_libs "$root/usr/bin/whatsapp-app"
  compgen -G "$root/usr/share/applications/*.desktop" >/dev/null || die 'el AppImage no trae .desktop'
  compgen -G "$root/usr/share/licenses/*/LICENSE" >/dev/null || die 'el AppImage no trae la licencia'
  compgen -G "$root/usr/share/licenses/*/THIRD_PARTY_LICENSES.txt" >/dev/null || die 'el AppImage no trae las licencias de terceros'
  app=(env APPIMAGE_EXTRACT_AND_RUN=1 /tmp/app.AppImage)
else
  case "$family" in
    deb)
      upgrade_from_old "$(only '*.deb')"
      package=kiub-app; files="$(dpkg -L "$package")" ;;
    rpm-dnf)
      upgrade_from_old "$(only '*.rpm')"
      package=kiub-app; files="$(rpm -ql "$package")" ;;
    rpm-zypper)
      upgrade_from_old "$(only '*.rpm')"
      package=kiub-app; files="$(rpm -ql "$package")" ;;
    arch)
      upgrade_from_old "$(only '*.pkg.tar.zst')"
      package=kiubapp; files="$(pacman -Qlq "$package")" ;;
  esac
  check_libs /usr/bin/whatsapp-app
  [[ -x /usr/bin/kiubapp-diagnostico ]] || die 'falta /usr/bin/kiubapp-diagnostico'
  [[ -x /usr/bin/wa-sidecar ]] || die 'falta /usr/bin/wa-sidecar'
  entry="$(grep '\.desktop$' <<<"$files" | head -n 1)"
  cat "$entry"
  grep -q '^Icon=.' "$entry" || die 'sin Icon'
  grep -q '^Categories=.' "$entry" || die 'sin Categories'
  grep -q '/usr/share/icons/.*whatsapp-app\.png$' <<<"$files" || die 'sin iconos'
  grep -q '/usr/share/metainfo/.*\.xml$' <<<"$files" || die 'sin metainfo'
  grep -q '/usr/share/licenses/.*/LICENSE$' <<<"$files" || die 'sin licencia'
  grep -q '/usr/share/licenses/.*/THIRD_PARTY_LICENSES\.txt$' <<<"$files" || die 'sin licencias de terceros'
  tools
  app=(/usr/bin/whatsapp-app)
fi

if [[ "$mode" != appimage ]]; then
  test_installed_helper
fi

# Perfil vacío. Sin GPU en el contenedor, WebKit se pinta por software.
profile="$(mktemp -d)"
no_keyring_home=
weston_pid=
runner=
stop_runner() {
  local attempt
  pkill -x whatsapp-app 2>/dev/null || true
  if [[ -n "$runner" ]]; then
    for ((attempt = 0; attempt < 50; attempt++)); do
      if ! kill -0 "$runner" 2>/dev/null; then break; fi
      sleep 0.1
    done
    kill "$runner" 2>/dev/null || true
    wait "$runner" 2>/dev/null || true
    runner=
  fi
  for ((attempt = 0; attempt < 20; attempt++)); do
    if ! pgrep -x whatsapp-app >/dev/null && ! pgrep -x wa-sidecar >/dev/null; then return 0; fi
    sleep 0.1
  done
  pkill -KILL -x whatsapp-app 2>/dev/null || true
  pkill -KILL -x wa-sidecar 2>/dev/null || true
}
cleanup() {
  local status=$?
  trap - EXIT INT TERM HUP
  if [[ -n "$runner" ]]; then stop_runner; fi
  if [[ -n "$weston_pid" ]]; then
    kill "$weston_pid" 2>/dev/null || true
    wait "$weston_pid" 2>/dev/null || true
    weston_pid=
  fi
  if [[ -n "$profile" ]]; then rm -rf "$profile"; fi
  if [[ -n "$no_keyring_home" ]]; then rm -rf "$no_keyring_home"; fi
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

export HOME="$profile" XDG_RUNTIME_DIR="$profile/run"
export WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 LIBGL_ALWAYS_SOFTWARE=1
unset DISPLAY GDK_BACKEND WAYLAND_DISPLAY
mkdir -m 700 "$XDG_RUNTIME_DIR"

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
keyring_helper="$script_dir/smoke-keyring.sh"
[[ -f "$keyring_helper" ]] || die "falta el ayudante del llavero de prueba: $keyring_helper"

# Bus de sesión mínimo sin directorios de servicios: nada se activa por D-Bus y el único
# Secret Service es el gnome-keyring de prueba que arranca el ayudante. La política deja
# conectar al usuario sin privilegios que ejecuta el llavero y poseer org.freedesktop.secrets.
bus_conf="$profile/session.conf"
cat >"$bus_conf" <<'DBUSCONF'
<!DOCTYPE busconfig PUBLIC "-//freedesktop//DTD D-Bus Bus Configuration 1.0//EN"
 "http://www.freedesktop.org/standards/dbus/1.0/busconfig.dtd">
<busconfig>
  <type>session</type>
  <listen>unix:tmpdir=/tmp</listen>
  <auth>EXTERNAL</auth>
  <policy context="default">
    <allow send_destination="*" eavesdrop="true"/>
    <allow eavesdrop="true"/>
    <allow user="*"/>
    <allow own="*"/>
    <allow own="org.freedesktop.secrets"/>
  </policy>
</busconfig>
DBUSCONF

# Weston sin pantalla: Wayland puro, sin Xvfb ni XWayland. El backend se llamó
# headless-backend.so hasta Weston 13 y headless desde Weston 14.
start_weston() {
  local backend attempt
  for backend in headless-backend.so headless; do
    rm -f "$XDG_RUNTIME_DIR/kiub" "$XDG_RUNTIME_DIR/kiub.lock"
    weston --backend="$backend" --socket=kiub --idle-time=0 >"$profile/weston.log" 2>&1 &
    weston_pid=$!
    for attempt in $(seq 1 50); do
      [[ -S "$XDG_RUNTIME_DIR/kiub" ]] && return 0
      kill -0 "$weston_pid" 2>/dev/null || break
      sleep 0.2
    done
    kill "$weston_pid" 2>/dev/null || true
    wait "$weston_pid" 2>/dev/null || true
    weston_pid=
  done
  return 1
}
if ! start_weston; then
  tail -n 40 "$profile/weston.log" || true
  die 'weston no arrancó en Wayland sin pantalla'
fi

# Gnome-keyring de prueba dentro del bus, con contraseña al azar y HOME temporal que
# el ayudante borra al salir. Solo abre la app cuando org.freedesktop.secrets responde.
WAYLAND_DISPLAY=kiub dbus-run-session --config-file="$bus_conf" -- \
  bash "$keyring_helper" "$profile/keyring.ready" -- "${app[@]}" \
  >"$profile/app.log" 2>&1 &
runner=$!
keyring_ready=no
for ((attempt = 0; attempt < 150; attempt++)); do
  if [[ -f "$profile/keyring.ready" ]]; then keyring_ready=si; break; fi
  if ! kill -0 "$runner" 2>/dev/null; then break; fi
  sleep 0.1
done
if [[ "$keyring_ready" != si ]]; then
  tail -n 40 "$profile/app.log" || true
  stop_runner
  die 'el llavero de prueba no respondió (org.freedesktop.secrets) antes de abrir la app'
fi
sleep 20
alive=yes
pgrep -x whatsapp-app >/dev/null || alive=app
pgrep -x wa-sidecar >/dev/null || alive="$alive sidecar"
tail -n 40 "$profile/app.log" || true
if [[ "$alive" != yes ]]; then
  tail -n 40 "$profile/weston.log" || true
  die "no sigue vivo tras 20 s: ${alive#yes }"
fi
stop_runner

# Sin Secret Service en un perfil nuevo: la app sigue viva, el sidecar no arranca y
# no se crea session.db ni chats.db.
no_keyring_home="$(mktemp -d)"
chmod 700 "$no_keyring_home"
env -u GNOME_KEYRING_CONTROL -u XDG_DATA_HOME -u XDG_CONFIG_HOME -u XDG_CACHE_HOME \
  HOME="$no_keyring_home" WAYLAND_DISPLAY=kiub \
  dbus-run-session --config-file="$bus_conf" -- "${app[@]}" \
  >"$no_keyring_home/app.log" 2>&1 &
runner=$!
sleep 10
alive=yes
pgrep -x whatsapp-app >/dev/null || alive=app
if pgrep -x wa-sidecar >/dev/null; then alive="$alive sidecar"; fi
tail -n 40 "$no_keyring_home/app.log" || true
if [[ "$alive" != yes ]]; then
  stop_runner
  die "sin Secret Service: ${alive#yes }"
fi
bases="$(find "$no_keyring_home" -type f \( -name session.db -o -name chats.db \) -print -quit 2>/dev/null || true)"
if [[ -n "$bases" ]]; then
  stop_runner
  die "sin Secret Service se creó una base: ${bases#"$no_keyring_home"/}"
fi
stop_runner
rm -rf "$no_keyring_home"
no_keyring_home=

kill "$weston_pid" 2>/dev/null || true
wait "$weston_pid" 2>/dev/null || true
weston_pid=

# Sin sesión Wayland: aviso claro en español y salida ordenada, sin pánico.
if env -u WAYLAND_DISPLAY -u WAYLAND_SOCKET -u DISPLAY -u GDK_BACKEND \
  -u DBUS_SESSION_BUS_ADDRESS XDG_SESSION_TYPE=x11 "${app[@]}" \
  >"$profile/no-wayland.log" 2>&1; then
  die 'arrancó sin sesión Wayland'
fi
cat "$profile/no-wayland.log"
grep -q 'KiubApp necesita una sesión Wayland' "$profile/no-wayland.log" \
  || die 'no mostró el aviso al faltar Wayland'
! grep -qi 'panicked\|panico\|pánico' "$profile/no-wayland.log" \
  || die 'pánico al faltar Wayland'

if [[ "$mode" != appimage ]]; then
  case "$family" in
    deb) apt-get remove -y "$package" ;;
    rpm-dnf) dnf remove -y "$package" ;;
    rpm-zypper) zypper -n remove "$package" ;;
    arch) pacman -R --noconfirm "$package" ;;
  esac
  [[ ! -e /usr/bin/whatsapp-app && ! -e /usr/bin/wa-sidecar ]] || die 'quedan binarios tras desinstalar'
fi
echo "OK: $PRETTY_NAME ($mode)"
