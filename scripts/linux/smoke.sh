#!/usr/bin/env bash
# Prueba de arranque. SOLO para un contenedor limpio y desechable: instala y desinstala.
#   docker run --rm --init -v "$PWD:/w:ro" IMAGEN bash /w/scripts/linux/smoke.sh /w/dist [appimage]
# Elige el paquete según la distribución (.deb, .rpm o .pkg.tar.zst); con «appimage», el AppImage.
# Instala, revisa bibliotecas y archivos de menú, abre la app 20 s con un perfil vacío
# (no vincula ninguna cuenta) y la desinstala.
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
    deb) apt-get install -y xvfb xauth dbus procps ;;
    rpm-dnf) dnf install -y /usr/bin/xvfb-run /usr/bin/xauth /usr/bin/dbus-run-session /usr/bin/pgrep ;;
    # zypper no resuelve rutas de archivo: aquí van nombres de paquete.
    rpm-zypper) zypper -n install xvfb-run xauth dbus-1-daemon procps ;;
    arch) pacman -S --noconfirm --needed xorg-server-xvfb xorg-xauth dbus procps-ng ;;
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

# Perfil vacío. Sin GPU en el contenedor, WebKit se pinta por software.
profile="$(mktemp -d)"
export HOME="$profile" XDG_RUNTIME_DIR="$profile/run"
export WEBKIT_DISABLE_DMABUF_RENDERER=1 WEBKIT_DISABLE_COMPOSITING_MODE=1 LIBGL_ALWAYS_SOFTWARE=1
mkdir -m 700 "$XDG_RUNTIME_DIR"
xvfb-run -a dbus-run-session -- "${app[@]}" >"$profile/app.log" 2>&1 &
runner=$!
sleep 20
alive=yes
pgrep -x whatsapp-app >/dev/null || alive=app
pgrep -x wa-sidecar >/dev/null || alive="$alive sidecar"
tail -n 40 "$profile/app.log" || true
[[ "$alive" == yes ]] || die "no sigue vivo tras 20 s: ${alive#yes }"
pkill -x whatsapp-app || true
kill "$runner" 2>/dev/null || true
wait "$runner" 2>/dev/null || true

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
