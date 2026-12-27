#!/usr/bin/env bash
# Arranca un gnome-keyring de PRUEBA dentro de la sesión D-Bus actual, como usuario sin
# privilegios, lo desbloquea con una contraseña aleatoria en un HOME temporal (se borra
# al salir), comprueba que la colección por defecto de org.freedesktop.secrets existe y
# está desbloqueada, y solo entonces ejecuta la orden indicada.
# Uso: smoke-keyring.sh ARCHIVO_LISTO -- ORDEN [ARGUMENTOS...]
set -euo pipefail

die() { echo "FALLO: $*" >&2; exit 1; }

[[ $# -ge 3 && "$2" == -- ]] || die 'uso: smoke-keyring.sh archivo_listo -- orden [args...]'
ready="$1"
shift 2
[[ -n "${DBUS_SESSION_BUS_ADDRESS:-}" ]] || die 'sin sesión D-Bus para el llavero de prueba'
command -v gnome-keyring-daemon >/dev/null || die 'falta gnome-keyring-daemon'
command -v dbus-send >/dev/null || die 'falta dbus-send'
command -v setpriv >/dev/null || die 'falta setpriv'
id -u nobody >/dev/null 2>&1 || die 'falta el usuario nobody'

# El daemon de prueba corre como «nobody» (en un escritorio también es un proceso de
# usuario, no de root) y con una copia del binario sin capacidades: en Fedora y Arch
# el paquete trae cap_ipc_lock y gnome-keyring 48+ aborta en contenedores que no la
# conceden. La copia vive solo en esta carpeta temporal; el paquete no se toca.
daemon_bin="$(command -v gnome-keyring-daemon)"
keyring_home="$(mktemp -d "${TMPDIR:-/tmp}/kiubapp-keyring.XXXXXX")"
chmod 700 "$keyring_home"
mkdir -p -m 700 "$keyring_home/.local/share/keyrings" "$keyring_home/run" \
  "$keyring_home/.config" "$keyring_home/.cache"
daemon_copy="$keyring_home/gnome-keyring-daemon"
cat "$daemon_bin" >"$daemon_copy"
chmod 755 "$daemon_copy"
: >"$keyring_home/daemon.log"
run_uid="$(id -u nobody)"
run_gid="$(id -g nobody)"
chown -R "$run_uid:$run_gid" "$keyring_home"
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
  setpriv --reuid="$run_uid" --regid="$run_gid" --clear-groups --no-new-privs \
  "$daemon_copy" --foreground --unlock --components=secrets \
  >"$keyring_home/daemon.log" 2>&1 &
daemon_pid=$!
unset password

# Nombres según la especificación de Secret Service: servicio org.freedesktop.secrets,
# objeto /org/freedesktop/secrets, interfaz org.freedesktop.Secret.Service, método
# ReadAlias(string) -> object path (o «/» si no hay colección) y propiedad Locked de
# org.freedesktop.Secret.Collection leída con org.freedesktop.DBus.Properties.Get.
err_file="$keyring_home/dbus.err"
last_error=
listo=no
for ((attempt = 0; attempt < 100; attempt++)); do
  if ! kill -0 "$daemon_pid" 2>/dev/null; then
    tail -n 20 "$keyring_home/daemon.log" >&2 || true
    die 'gnome-keyring-daemon terminó antes de ofrecer org.freedesktop.secrets'
  fi
  if ! reply="$(dbus-send --session --print-reply --reply-timeout=1000 \
    --dest=org.freedesktop.secrets /org/freedesktop/secrets \
    org.freedesktop.Secret.Service.ReadAlias \
    string:default 2>"$err_file")"; then
    detail="$(tr '\n' ' ' <"$err_file" 2>/dev/null || true)"
    last_error="ReadAlias(default): ${detail:-dbus-send falló sin mensaje}"
    sleep 0.1
    continue
  fi
  collection="$(printf '%s\n' "$reply" | sed -n 's/^[[:space:]]*object path "\(.*\)"[[:space:]]*$/\1/p' | tail -n 1)"
  if [[ -z "$collection" || "$collection" == "/" ]]; then
    last_error="ReadAlias(default) no encontró la colección por defecto (devolvió «${collection:-vacío}»)"
    sleep 0.1
    continue
  fi
  if ! reply="$(dbus-send --session --print-reply --reply-timeout=1000 \
    --dest=org.freedesktop.secrets "$collection" \
    org.freedesktop.DBus.Properties.Get \
    string:org.freedesktop.Secret.Collection string:Locked \
    2>"$err_file")"; then
    detail="$(tr '\n' ' ' <"$err_file" 2>/dev/null || true)"
    last_error="Properties.Get(Locked) en $collection: ${detail:-dbus-send falló sin mensaje}"
    sleep 0.1
    continue
  fi
  locked="$(printf '%s\n' "$reply" | sed -E -n 's/.*boolean[[:space:]]+(true|false).*/\1/p' | tail -n 1)"
  if [[ "$locked" == false ]]; then
    listo=si
    break
  fi
  last_error="la colección por defecto $collection no está desbloqueada (Locked=${locked:-desconocido})"
  sleep 0.1
done
if [[ "$listo" != si ]]; then
  tail -n 20 "$keyring_home/daemon.log" >&2 || true
  [[ -z "$last_error" ]] || echo "último error de dbus-send: $last_error" >&2
  die 'org.freedesktop.secrets no responde o su colección por defecto no está desbloqueada en la sesión D-Bus de prueba'
fi
: >"$ready"

"$@" &
child_pid=$!
status=0
wait "$child_pid" || status=$?
child_pid=
exit "$status"
