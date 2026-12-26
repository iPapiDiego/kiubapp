#!/usr/bin/env bash
# Regresiones del ayudante sin root ni gestores reales (bash 3.2).
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd -P)
base=$(mktemp -d)
base=$(cd "$base" && pwd -P)
trap 'rm -rf "$base"' EXIT
bin="$base/bin"
stage="$base/stage"
mkdir -p "$bin" "$stage" "$base/src"
for tool in bash env cp rm mkdir mktemp dirname sed grep cut cat chmod; do
  path=$(command -v "$tool")
  ln -s "$path" "$bin/$tool"
done
sumcmd=$(command -v sha256sum || true)
if [ -z "$sumcmd" ]; then sumcmd="$(command -v shasum) -a 256"; fi
cat >"$bin/id" <<'MOCK'
#!/usr/bin/env bash
echo 0
MOCK
cat >"$bin/sha256sum" <<MOCK
#!/usr/bin/env bash
exec $sumcmd "\$@"
MOCK
cat >"$bin/dpkg-deb" <<'MOCK'
#!/usr/bin/env bash
case "$3" in Package) echo kiub-app;; Architecture) echo amd64;; esac
MOCK
cat >"$bin/rpm" <<'MOCK'
#!/usr/bin/env bash
case "$3" in '%{NAME}') echo kiub-app;; '%{ARCH}') echo x86_64;; esac
MOCK
cat >"$bin/manager" <<MOCK
#!/usr/bin/env bash
umask >'$base/mask'
printf '%s\n' "\${DEBIAN_FRONTEND-}" >'$base/frontend'
printf '%s\n' "\$@" >'$base/args'
for arg in "\$@"; do file="\$arg"; done
ls -ld "\$file" "\$(dirname "\$file")" >'$base/modes'
if [ -f '$base/fail' ]; then cat '$base/fail' >&2; exit 1; fi
MOCK
path=$(command -v ls); ln -s "$path" "$bin/ls"
chmod +x "$bin/id" "$bin/sha256sum" "$bin/dpkg-deb" "$bin/rpm" "$bin/manager"
ln -s manager "$bin/apt-get"
ln -s manager "$bin/zypper"
sed -E -e "s#^PATH=.*#PATH='$bin'#" -e "s#^STAGING_PARENT=.*#STAGING_PARENT='$stage'#" "$root/src-tauri/resources/linux/kiubapp-update-helper" >"$base/helper"
printf package >"$base/src/package"
sum=$($sumcmd "$base/src/package" | cut -c1-64)
run() { env -i PATH="$bin" "$bin/bash" "$base/helper" "$1" "$base/src/package" "$sum"; }
fail() { echo "FALLA: $*" >&2; exit 1; }
run deb || fail 'apt'
[ "$(cat "$base/mask")" = 0022 ] || fail 'umask del gestor debe ser 022'
[ "$(cat "$base/frontend")" = noninteractive ] || fail 'apt debe ser no interactivo'
! grep -Eq '^.(....w|.......w)' "$base/modes" || fail 'copia y carpeta deben ser privadas'
! cut -c5-10 "$base/modes" | grep -v '^------$' >/dev/null || fail 'copia y carpeta no deben ser accesibles por terceros'
run rpm || fail 'zypper'
grep -Fx -- '--allow-unsigned-rpm' "$base/args" >/dev/null || fail 'zypper debe admitir rpm sin firma'
for word in clock-utils block-device unlock-helper; do
  printf 'error: package %s is broken\n' "$word" >"$base/fail"
  code=0
  run deb || code=$?
  [ "$code" = 1 ] || fail "$word no es bloqueo (salió $code)"
done
echo 'Regresiones del ayudante: OK'
