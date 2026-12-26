#!/usr/bin/env bash
# Prueba del ayudante privilegiado del actualizador (U4 y U5) sin root ni paquetes reales:
# gestores simulados en una carpeta temporal. Vale para Linux y macOS (bash 3.2).
#   bash scripts/linux/test-update-helper.sh [ruta_del_ayudante]
#
# Contrato del ayudante: kiubapp-update-helper <deb|rpm|arch> <ruta absoluta> <sha256>
#   0 instalado · 1 fallo del gestor · 2 argumentos no válidos · 3 la suma no coincide
#   4 paquete o arquitectura equivocados · 5 falta el gestor · 10 gestor ocupado
#   11 dependencia ausente. Nunca 126 ni 127 (los usa pkexec).
# Para poder simularlo: una sola línea «PATH=…», otra «STAGING_PARENT=…» (carpeta donde
# crea la suya), órdenes sin ruta absoluta y, si comprueba que es root, con «id -u».
set -u

root="$(cd "$(dirname "$0")/../.." && pwd -P)"
helper="${1:-$root/src-tauri/resources/linux/kiubapp-update-helper}"
installed='/usr/lib/kiubapp/kiubapp-update-helper'

[[ -f "$helper" ]] || { echo "FALLA - falta el ayudante: $helper"; exit 1; }
# Sin estas dos líneas no se ejecuta: usaría los gestores reales del equipo.
for line in PATH STAGING_PARENT; do
  [[ "$(grep -Ec "^(readonly |export )?$line=" "$helper")" == 1 ]] ||
    { echo "FALLA - el ayudante necesita una sola línea «$line=…»; no se ejecuta."; exit 1; }
done
if grep -Eq '(^|[^[:alnum:]_])/(usr/)?s?bin/(apt-get|dpkg-deb|dnf|zypper|rpm|pacman)' "$helper"; then
  echo 'FALLA - el ayudante llama a un gestor por ruta absoluta; no se ejecuta.'
  exit 1
fi

real_sum="$(command -v sha256sum || true)"
[[ -n "$real_sum" ]] || real_sum="$(command -v shasum) -a 256"
base="$(mktemp -d)"
base="$(cd "$base" && pwd -P)"
trap 'chmod -R u+w "$base" 2>/dev/null; rm -rf "$base"' EXIT

failures=0
total=0
case_name=''
number=0

check() { # descripción, orden…
  local what="$1"
  shift
  total=$((total + 1))
  if ! "$@" >/dev/null 2>&1; then
    failures=$((failures + 1))
    echo "FALLA - $case_name: $what"
  fi
}

fake() { # nombre, cuerpo
  rm -f "$bin/$1"
  { echo '#!/usr/bin/env bash'; echo "$2"; } >"$bin/$1"
  chmod 755 "$bin/$1"
}

# Cada gestor anota su llamada, los permisos y la suma de lo que instala, y sale
# con lo que diga ctl/<nombre>.
installer_body() { # nombre
  cat <<EOF
echo "$1 \$*" >>'$dir/calls'
file=''
for arg in "\$@"; do file="\$arg"; done
if [[ -f "\$file" ]]; then
  ls -ld "\$file" "\$(dirname "\$file")" >>'$dir/perms'
  $real_sum "\$file" | cut -c1-64 >>'$dir/installed-sum'
fi
[[ -f '$dir/ctl/$1.out' ]] && cat '$dir/ctl/$1.out' >&2
[[ -f '$dir/ctl/$1.status' ]] && exit "\$(cat '$dir/ctl/$1.status')"
exit 0
EOF
}

# Metadatos: cada paquete falso es un texto «name=…» y «arch=…».
meta='field() { sed -n "s/^$1=//p" "$2"; }'

dpkg_deb_body='[[ "$1" == -f || "$1" == --field ]] || exit 2
file="$2"; shift 2
[[ $# -eq 0 ]] && set -- Package Architecture
one=$#
for key in "$@"; do
  case "$key" in
    Package) value="$(field name "$file")" ;;
    Architecture) value="$(field arch "$file")" ;;
    *) value="" ;;
  esac
  if [[ $one -eq 1 ]]; then echo "$value"; else echo "$key: $value"; fi
done'

rpm_body='format=""; file=""
while [[ $# -gt 0 ]]; do
  case "$1" in --qf | --queryformat) format="$2"; shift ;; *) file="$1" ;; esac
  shift
done
name_tag="%{NAME}"; arch_tag="%{ARCH}"
format="${format//"$name_tag"/$(field name "$file")}"
format="${format//"$arch_tag"/$(field arch "$file")}"
printf "%b" "$format"'

bsdtar_body='file=""
for arg in "$@"; do [[ -f "$arg" ]] && file="$arg"; done
echo "pkgname = $(field name "$file")"
echo "arch = $(field arch "$file")"'

pacman_query='file=""
for arg in "$@"; do file="$arg"; done
case "$1" in
  -Qp) echo "$(field name "$file") 9.9.9-1"; exit 0 ;;
  -Qip | -Qpi)
    echo "Name            : $(field name "$file")"
    echo "Architecture    : $(field arch "$file")"
    exit 0 ;;
esac'

setup() { # nombre del caso
  case_name="$1"
  number=$((number + 1))
  dir="$base/case$number"
  bin="$dir/bin"
  stage="$dir/stage"
  src="$dir/src"
  mkdir -p "$bin" "$stage" "$src" "$dir/ctl" "$dir/cwd"
  : >"$dir/calls"
  local tool path
  for tool in bash env cp mv rm rmdir mkdir mktemp cat chmod ln ls find stat realpath readlink \
    dirname basename cut awk sed grep head tail tr wc sort uniq install cmp touch date sleep tee; do
    path="$(command -v "$tool" || true)"
    [[ "$path" == /* ]] && ln -s "$path" "$bin/$tool"
  done
  fake id 'echo 0'
  fake chown 'exit 0'
  fake sha256sum "[[ -f '$dir/ctl/tamper' ]] && echo cambiado >>\"\$(cat '$dir/ctl/tamper')\"
exec $real_sum \"\$@\""
  fake dpkg-deb "$meta
$dpkg_deb_body"
  fake rpm "$meta
$rpm_body"
  fake bsdtar "$meta
$bsdtar_body"
  fake pacman "$meta
$pacman_query
$(installer_body pacman)"
  fake apt-get "$(installer_body apt-get)"
  fake dnf "$(installer_body dnf)"
  fake zypper "$(installer_body zypper)"
  sed -E -e "s#^(readonly |export )?PATH=.*#PATH='$bin'#" \
    -e "s#^(readonly |export )?STAGING_PARENT=.*#STAGING_PARENT='$stage'#" "$helper" >"$dir/helper"
}

package() { # familia, [nombre, arquitectura]; deja $pkg y $sum
  local name='' arch='' file=''
  case "$1" in
    deb) name=kiub-app arch=amd64 file='KiubApp_9.9.9_amd64.deb' ;;
    rpm) name=kiub-app arch=x86_64 file='KiubApp-9.9.9-1.x86_64.rpm' ;;
    arch) name=kiubapp arch=x86_64 file='kiubapp-9.9.9-1-x86_64.pkg.tar.zst' ;;
  esac
  pkg="$src/$file"
  printf 'name=%s\narch=%s\n' "${2:-$name}" "${3:-$arch}" >"$pkg"
  sum="$($real_sum "$pkg" | cut -c1-64)"
}

run() { # argumentos del ayudante; deja $code
  (cd "$dir/cwd" && env -i PATH="$bin" "$bin/bash" "$dir/helper" "$@") >"$dir/output" 2>&1 </dev/null
  code=$?
}

expect_exit() { check "código $1 (salió $code)" test "$code" = "$1"; }
called() { grep -Eq -- "$1" "$dir/calls"; }
nothing_installed() { ! grep -Eq '^(apt-get|dnf|zypper|pacman) ' "$dir/calls"; }
stage_clean() { [[ -z "$(find "$stage" -mindepth 1)" ]]; }
not_writable_by_others() { [[ -s "$dir/perms" ]] && ! grep -Eq '^.(....w|.......w)' "$dir/perms"; }
installed_original() { [[ "$(cat "$dir/installed-sum" 2>/dev/null)" == "$sum" ]]; }
staged() { # gestor, extensión
  grep -E "^$1 " "$dir/calls" | grep -Fq " $stage/" && grep -E "^$1 " "$dir/calls" | grep -Eq -- "$2\$"
}
rejected() { # código
  expect_exit "$1"
  check 'no se instala nada' nothing_installed
  check 'no quedan restos' stage_clean
}

# --- Instalación correcta -------------------------------------------------
installs() { # gestor, patrón de la orden, extensión
  expect_exit 0
  check "usa $1 como se espera" called "$2"
  check 'instala la copia de la carpeta propia, no el original' staged "$1" "$3"
  check 'la copia instalada es la comprobada' installed_original
  check 'ni la copia ni su carpeta las puede escribir otro usuario' not_writable_by_others
  check 'no quedan restos' stage_clean
  check 'el original sigue ahí' test -f "$pkg"
}
setup 'deb con apt-get'
package deb; run deb "$pkg" "$sum"
installs apt-get '^apt-get (.* )?install ' '\.deb'
check 'apt-get no pregunta' called '^apt-get (.* )?(-y|--yes|--assume-yes)( |$)'
setup 'rpm con dnf'
package rpm; run rpm "$pkg" "$sum"
installs dnf '^dnf (.* )?(install|reinstall|upgrade) ' '\.rpm'
check 'dnf no pregunta' called '^dnf (.* )?(-y|--assumeyes)( |$)'
setup 'rpm con zypper'
rm "$bin/dnf"
package rpm; run rpm "$pkg" "$sum"
installs zypper '^zypper (.* )?(install|in) ' '\.rpm'
check 'zypper no pregunta' called '^zypper (.* )?(--non-interactive|-n)( |$)'
setup 'arch con pacman -U'
package arch; run arch "$pkg" "$sum"
installs pacman '^pacman -U ' '\.pkg\.tar\.zst'
check 'pacman no pregunta' called '^pacman -U (.* )?--noconfirm( |$)'

setup 'el original cambia mientras se comprueba'
package deb
echo "$pkg" >"$dir/ctl/tamper"
run deb "$pkg" "$sum"
expect_exit 0
check 'se comprueba e instala la copia, no el original' installed_original

# --- Entradas rechazadas --------------------------------------------------
for family in '' apt DEB appimage 'deb rpm' 'deb;touch PWNED' '../deb'; do
  setup "familia «${family}»"
  package deb; run "$family" "$pkg" "$sum"
  rejected 2
  check 'no ejecuta texto de los argumentos' test ! -e "$dir/cwd/PWNED"
done

setup 'sin argumentos'; package deb; run; rejected 2
setup 'faltan argumentos'; package deb; run deb "$pkg"; rejected 2
setup 'sobran argumentos'; package deb; run deb "$pkg" "$sum" extra; rejected 2

setup 'ruta relativa'
package deb; cp "$pkg" "$dir/cwd/rel.deb"
run deb rel.deb "$sum"; rejected 2
setup 'ruta vacía'; package deb; run deb '' "$sum"; rejected 2
setup 'ruta que no existe'; package deb; run deb "$src/no-existe.deb" "$sum"; rejected 2
setup 'ruta que es una carpeta'; package deb; mkdir "$src/dir.deb"; run deb "$src/dir.deb" "$sum"; rejected 2
setup 'enlace simbólico'
package deb; ln -s "$pkg" "$src/enlace.deb"
run deb "$src/enlace.deb" "$sum"; rejected 2

for bad in vacia corta larga letras con-orden; do
  setup "suma no válida ($bad)"
  package deb
  case "$bad" in
    vacia) value='' ;;
    corta) value="${sum:1}" ;;
    larga) value="${sum}a" ;;
    letras) value="$(printf 'z%.0s' $(seq 1 64))" ;;
    con-orden) value="$sum;touch PWNED" ;;
  esac
  run deb "$pkg" "$value"
  rejected 2
  check 'no ejecuta texto de los argumentos' test ! -e "$dir/cwd/PWNED"
done

setup 'nombre de archivo con órdenes dentro'
package deb
odd="$src/"'a b;$(touch PWNED) `touch PWNED2`.deb'
cp "$pkg" "$odd"
run deb "$odd" "$sum"
check 'no ejecuta nada del nombre' test -z "$(find "$dir" -name 'PWNED*')"
check "lo instala o lo rechaza (salió $code)" test "$code" = 0 -o "$code" = 2

setup 'suma que no coincide'
package deb
run deb "$pkg" "$(printf '0%.0s' $(seq 1 64))"
rejected 3

# --- Paquete equivocado ---------------------------------------------------
for spec in 'deb otra-app amd64' 'deb kiubapp amd64' 'deb kiub-app arm64' \
  'rpm otra-app x86_64' 'rpm kiub-app aarch64' 'arch kiub-app x86_64' 'arch kiubapp aarch64'; do
  set -- $spec
  setup "paquete equivocado ($spec)"
  package "$1" "$2" "$3"
  run "$1" "$pkg" "$sum"
  rejected 4
done

# --- Fallos del gestor ----------------------------------------------------
for spec in 'deb apt-get' 'rpm dnf zypper' 'arch pacman'; do
  set -- $spec
  family="$1"
  shift
  setup "$family sin gestor"
  for tool in "$@"; do rm "$bin/$tool"; done
  package "$family"
  run "$family" "$pkg" "$sum"
  expect_exit 5
  check 'no quedan restos' stage_clean
done

manager_fails() { # caso, familia, gestor, código del gestor, salida, código esperado
  setup "$1"
  [[ "$3" == zypper ]] && rm "$bin/dnf"
  echo "$4" >"$dir/ctl/$3.status"
  echo "$5" >"$dir/ctl/$3.out"
  package "$2"
  run "$2" "$pkg" "$sum"
  expect_exit "$6"
  check 'no quedan restos' stage_clean
}
manager_fails 'apt ocupado' deb apt-get 100 \
  'E: Could not get lock /var/lib/dpkg/lock-frontend. It is held by process 42 (apt)' 10
manager_fails 'dnf ocupado' rpm dnf 1 \
  "error: can't create transaction lock on /var/lib/rpm/.rpm.lock (Resource temporarily unavailable)" 10
manager_fails 'zypper ocupado' rpm zypper 7 \
  'System management is locked by the application with pid 42 (zypper).' 10
manager_fails 'pacman ocupado' arch pacman 1 \
  'error: failed to init transaction (unable to lock database)' 10
manager_fails 'apt sin una dependencia' deb apt-get 100 \
  'The following packages have unmet dependencies:
 kiub-app : Depends: libasound2t64 but it is not installable
E: Unable to correct problems, you have held broken packages.' 11
manager_fails 'dnf sin una dependencia' rpm dnf 1 \
  'Error:
 Problem: conflicting requests
  - nothing provides libasound.so.2()(64bit) needed by kiub-app-9.9.9-1.x86_64' 11
manager_fails 'zypper sin una dependencia' rpm zypper 4 \
  "Problem: nothing provides 'libdbus-1.so.3()(64bit)' needed by the to be installed kiub-app" 11
manager_fails 'pacman sin una dependencia' arch pacman 1 \
  'error: failed to prepare transaction (could not satisfy dependencies)' 11
manager_fails 'otro fallo del gestor' deb apt-get 100 'E: Internal Error' 1
manager_fails 'el gestor sale con 126' deb apt-get 126 'fallo' 1
manager_fails 'el gestor sale con 127' arch pacman 127 'fallo' 1

# --- El archivo y su empaquetado ------------------------------------------
case_name='ayudante'
shell_text() { grep -En '(^|[;&|[:space:]])(eval|(ba)?sh -c)([[:space:]]|$)' "$helper" | grep -Ev '^[0-9]+:[[:space:]]*#'; }
check 'es ejecutable' test -x "$helper"
check 'empieza por un shebang de bash' test -n "$(head -n 1 "$helper" | grep -E '^#!(/usr/bin/env bash|/bin/bash|/usr/bin/bash)')"
check 'no usa eval ni sh -c' test -z "$(shell_text)"
conf="$root/src-tauri/tauri.conf.json"
for kind in deb rpm; do
  check "el .$kind lo instala en $installed (Arch lo hereda del .deb)" \
    bun -e "const c = require('$conf'); process.exit(c.bundle.linux.$kind.files['$installed'] === './resources/linux/kiubapp-update-helper' ? 0 : 1)"
done

echo "$((total - failures))/$total comprobaciones correctas."
[[ $failures -eq 0 ]]
