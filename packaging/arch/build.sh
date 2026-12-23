#!/usr/bin/env bash
# Construye el .pkg.tar.zst dentro de un contenedor archlinux:base-devel (desde la raíz):
#   docker run --rm -v "$PWD:/w" archlinux:base-devel bash /w/packaging/arch/build.sh /w/dist
# El argumento es la carpeta que contiene el .deb; el paquete se deja en ella.
set -euo pipefail
root="$(cd "$(dirname "$0")/../.." && pwd)"
dist="$(cd "${1:?uso: build.sh carpeta_con_el_deb}" && pwd)"
debs=("$dist"/*.deb)
[[ -f "${debs[0]}" && ${#debs[@]} -eq 1 ]] || { echo "Se esperaba un único .deb en $dist" >&2; exit 1; }
version="$(basename "${debs[0]}" | sed -n 's/^[^_]*_\([0-9][0-9.]*\)_.*/\1/p')"
[[ -n "$version" ]] || { echo 'No se pudo leer la versión del nombre del .deb.' >&2; exit 1; }

# makepkg se niega a ejecutarse como root.
id builder >/dev/null 2>&1 || useradd --create-home builder
work="$(mktemp -d)"
cp "$root/packaging/arch/PKGBUILD" "$root/LICENSE" "$root/COPYRIGHT" "$root/THIRD_PARTY_NOTICES.md" "$work/"
cp "${debs[0]}" "$work/app.deb"
chown -R builder "$work"
# -d: las dependencias se declaran pero no hacen falta para reempaquetar.
(cd "$work" && runuser -u builder -- env WA_VERSION="$version" PKGEXT=.pkg.tar.zst makepkg -d --noconfirm)
cp "$work"/*.pkg.tar.zst "$dist/"
