#!/usr/bin/env bash
# Prueba de pintado. SOLO en un contenedor archlinux desechable: instala el paquete y abre la
# app en Xvfb y en weston sin pantalla. La página (KIUB_PRUEBA_PINTADO) pone un fondo verde y
# cambia un recuadro pequeño: si la captura posterior pierde el verde, solo llegó la zona dañada.
#   paint-test.sh carpeta_con_el_paquete carpeta_de_capturas
set -uo pipefail
[[ -f /.dockerenv || -f /run/.containerenv ]] || { echo 'solo dentro de un contenedor' >&2; exit 1; }
dist="$(cd "$1" && pwd)"
mkdir -p "$2"
shots="$(cd "$2" && pwd)"

pacman -Syu --noconfirm || exit 1
pacman -S --noconfirm --needed xorg-server-xvfb xorg-xauth xcompmgr weston dbus imagemagick procps-ng mesa || exit 1
pacman -U --noconfirm "$dist"/*.pkg.tar.zst || exit 1
pacman -Q webkit2gtk-4.1

failures=0

# Porcentaje de la captura que es verde.
green() {
  magick "$1" -fuzz 6% -fill black +opaque '#00c853' -fill white -opaque '#00c853' \
    -format '%[fx:int(mean*1000)]' info: 2>/dev/null || echo 0
}

run() {
  local backend="$1" name="$2" expected="$3"
  shift 3
  local work="$shots/$backend-$name"
  mkdir -p "$work"
  export HOME="$work/home" XDG_RUNTIME_DIR="$work/run"
  rm -rf "$HOME" "$XDG_RUNTIME_DIR"
  mkdir -p -m 700 "$HOME" "$XDG_RUNTIME_DIR"
  local common=(KIUB_DIAGNOSTICO=1 KIUB_PRUEBA_PINTADO=1 LIBGL_ALWAYS_SOFTWARE=1)
  if [[ "$backend" == x11 ]]; then
    Xvfb :99 -screen 0 1280x900x24 +extension Composite +extension RENDER >"$work/server.log" 2>&1 &
    local server=$!
    sleep 2
    DISPLAY=:99 xcompmgr >/dev/null 2>&1 &
    local compositor=$!
    DISPLAY=:99 GDK_BACKEND=x11 env "${common[@]}" "$@" dbus-run-session -- whatsapp-app >"$work/app.log" 2>&1 &
    local app=$!
    sleep 14
    DISPLAY=:99 magick import -window root "$work/1.png"
    sleep 7
    DISPLAY=:99 magick import -window root "$work/2.png"
  else
    weston --backend=headless --renderer=gl --width=1280 --height=900 --socket=kiub --debug \
      --idle-time=0 >"$work/server.log" 2>&1 &
    local server=$! compositor=
    sleep 3
    WAYLAND_DISPLAY=kiub GDK_BACKEND=wayland env "${common[@]}" "$@" dbus-run-session -- whatsapp-app >"$work/app.log" 2>&1 &
    local app=$!
    sleep 14
    (cd "$work" && WAYLAND_DISPLAY=kiub weston-screenshooter && mv wayland-screenshot-*.png 1.png)
    sleep 7
    (cd "$work" && WAYLAND_DISPLAY=kiub weston-screenshooter && mv wayland-screenshot-*.png 2.png)
  fi
  pkill -x whatsapp-app
  sleep 1
  kill "$app" ${compositor:+"$compositor"} "$server" 2>/dev/null
  wait 2>/dev/null

  local first second result
  first="$(green "$work/1.png")"
  second="$(green "$work/2.png")"
  # La ventana de 1200x800 ocupa 833 por mil de la pantalla. Una franja sin pintar de 72 px
  # la deja en unos 780: el margen tiene que ser estrecho.
  if [[ "${first:-0}" -lt 200 && "${second:-0}" -lt 200 ]]; then
    result='sin-datos'
  elif [[ "${first:-0}" -ge 815 && "${second:-0}" -ge 815 ]]; then
    result='pinta-bien'
  else
    result='pintado-parcial'
  fi
  echo "$backend $name: $result (verde por mil: $first -> $second; se esperaba $expected)"
  echo "| $backend | $name | $result | $expected | $first → $second |" >>"$shots/resumen.md"
  [[ "$expected" == informativo || "$result" == "$expected" ]] || failures=$((failures + 1))
}

printf '| servidor | variante | resultado | esperado | verde ‰ |\n|---|---|---|---|---|\n' >"$shots/resumen.md"
for backend in wayland x11; do
  run "$backend" opaca pinta-bien KIUB_TRANSPARENCIA=0
  run "$backend" transparente pinta-bien KIUB_TRANSPARENCIA=1
  run "$backend" transparente-integrada pinta-bien KIUB_TRANSPARENCIA=1 KIUB_BARRA=integrada
  run "$backend" transparente-sin-parcial pinta-bien KIUB_TRANSPARENCIA=1 KIUB_DANOS=0
  run "$backend" opaca-sin-dmabuf pinta-bien KIUB_DMABUF=0
  # Reproduce el fallo del motor forzando lo que la app ya no permite.
  run "$backend" transparente-sin-dmabuf informativo KIUB_TRANSPARENCIA=1 KIUB_DMABUF=0
done
cat "$shots/resumen.md"
rm -rf "$shots"/*/home "$shots"/*/run
exit $((failures > 0))
