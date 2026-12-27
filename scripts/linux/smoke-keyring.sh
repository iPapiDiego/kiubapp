#!/usr/bin/env bash
# Arranca un gnome-keyring de PRUEBA dentro de la sesión D-Bus actual, lo desbloquea
# con una contraseña aleatoria en un HOME temporal (se borra al salir), comprueba que
# org.freedesktop.secrets responde y solo entonces ejecuta la orden indicada.
# Uso: smoke-keyring.sh ARCHIVO_LISTO -- ORDEN [ARGUMENTOS...]
set -euo pipefail

die() { echo "FALLO: $*" >&2; exit 1; }

[[ $# -ge 3 && "$2" == -- ]] || die 'uso: smoke-keyring.sh archivo_listo -- orden [args...]'
ready="$1"
shift 2
[[ -n "${DBUS_SESSION_BUS_ADDRESS:-}" ]] || die 'sin sesión D-Bus para el llavero de prueba'
command -v gnome-keyring-daemon >/dev/null || die 'falta gnome-keyring-daemon'
command -v dbus-send >/dev/null || die 'falta dbus-send'

keyring_home="$(mktemp -d "${TMPDIR:-/tmp}/kiubapp-keyring.XXXXXX")"
chmod 700 "$keyring_home"
mkdir -p -m 700 "$keyring_home/.local/share/keyrings" "$keyring_home/run" \
  "$keyring_home/.config" "$keyring_home/.cache"
daemon_pid=
child_pid=
cleanup() {
  local status=$?
  trap - EXIT INT TERM HUP
  if [[ -n "$child_pid" ]]; then
    kill "$child_pid" 2>/dev/null || true
    wait "$child_pid" 2>/dev/null || true
  fi
  if [[ -n "$daemon_pid" ]]; then
    kill "$daemon_pid" 2>/dev/null || true
    wait "$daemon_pid" 2>/dev/null || true
  fi
  rm -rf "$keyring_home"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

# La contraseña solo vive en memoria y entra por tubería (stdin), nunca en argumentos.
password="$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')"
[[ -n "$password" ]] || die 'no se pudo generar la contraseña del llavero de prueba'
printf '%s' "$password" | env \
  -u GNOME_KEYRING_CONTROL \
  HOME="$keyring_home" \
  XDG_DATA_HOME="$keyring_home/.local/share" \
  XDG_CONFIG_HOME="$keyring_home/.config" \
  XDG_CACHE_HOME="$keyring_home/.cache" \
  XDG_RUNTIME_DIR="$keyring_home/run" \
  gnome-keyring-daemon --foreground --unlock --components=secrets \
  >"$keyring_home/daemon.log" 2>&1 &
daemon_pid=$!
unset password

listo=no
for ((attempt = 0; attempt < 100; attempt++)); do
  if ! kill -0 "$daemon_pid" 2>/dev/null; then
    tail -n 20 "$keyring_home/daemon.log" >&2 || true
    die 'gnome-keyring-daemon terminó antes de ofrecer org.freedesktop.secrets'
  fi
  if dbus-send --session --print-reply --reply-timeout=1000 \
    --dest=org.freedesktop.secrets /org/freedesktop/secrets \
    org.freedesktop.Secret.Service.GetCollections >/dev/null 2>&1; then
    listo=si
    break
  fi
  sleep 0.1
done
if [[ "$listo" != si ]]; then
  tail -n 20 "$keyring_home/daemon.log" >&2 || true
  die 'org.freedesktop.secrets no responde en la sesión D-Bus de prueba'
fi
: >"$ready"

"$@" &
child_pid=$!
status=0
wait "$child_pid" || status=$?
child_pid=
exit "$status"
