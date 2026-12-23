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
  app=(env APPIMAGE_EXTRACT_AND_RUN=1 /tmp/app.AppImage)
else
  case "$family" in
    deb)
      apt-get install -y "$(only '*.deb')"
      package=whats-app; files="$(dpkg -L "$package")" ;;
    rpm-dnf)
      dnf install -y "$(only '*.rpm')"
      package=whats-app; files="$(rpm -ql "$package")" ;;
    rpm-zypper)
      zypper -n install --allow-unsigned-rpm "$(only '*.rpm')"
      package=whats-app; files="$(rpm -ql "$package")" ;;
    arch)
      pacman -U --noconfirm "$(only '*.pkg.tar.zst')"
      package=whatsapp-app-nativo; files="$(pacman -Qlq "$package")" ;;
  esac
  check_libs /usr/bin/whatsapp-app
  [[ -x /usr/bin/wa-sidecar ]] || die 'falta /usr/bin/wa-sidecar'
  entry="$(grep '\.desktop$' <<<"$files" | head -n 1)"
  cat "$entry"
  grep -q '^Icon=.' "$entry" || die 'sin Icon'
  grep -q '^Categories=.' "$entry" || die 'sin Categories'
  grep -q '/usr/share/icons/.*whatsapp-app\.png$' <<<"$files" || die 'sin iconos'
  grep -q '/usr/share/metainfo/.*\.xml$' <<<"$files" || die 'sin metainfo'
  grep -q '/usr/share/licenses/.*/LICENSE$' <<<"$files" || die 'sin licencia'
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
