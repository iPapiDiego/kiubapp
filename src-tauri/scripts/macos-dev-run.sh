#!/bin/bash
# Runner de Cargo en macOS. La app se ejecuta dentro de un .app mínimo en target/
# (UNUserNotificationCenter no funciona con un binario suelto). Los demás binarios,
# como los de `cargo test`, se firman y ejecutan igual que antes.
set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "macos-dev-run: falta la ruta del binario a ejecutar" >&2
  exit 1
fi

binary="$1"
shift
tauri_dir="$(cd "$(dirname "$0")/.." && pwd)"
config="$tauri_dir/tauri.conf.json"
identifier="$(plutil -extract identifier raw -o - "$config")"

identity='-'
identities="$(security find-identity -p codesigning 2>/dev/null || true)"
if grep -Fq '"WhatsApp Dev"' <<< "$identities"; then
  identity='WhatsApp Dev'
fi

sign() {
  if ! codesign --force --sign "$identity" --identifier "$identifier" "$1" >/dev/null 2>&1; then
    echo "macos-dev-run: no se pudo firmar; se ejecuta sin firmar." >&2
  fi
}

if [ "$(basename "$binary")" != "whatsapp-app" ]; then
  if [ "$identity" != '-' ]; then sign "$binary"; fi
  exec "$binary" "$@"
fi

name="$(plutil -extract productName raw -o - "$config")"
version="$(plutil -extract version raw -o - "$config")"
minimum="$(plutil -extract bundle.macOS.minimumSystemVersion raw -o - "$config")"
app="$(cd "$(dirname "$binary")" && pwd)/bundle-dev/$name.app"
contents="$app/Contents"
executable="$contents/MacOS/whatsapp-app"

mkdir -p "$contents/MacOS" "$contents/Resources"
# Se borra antes de copiar: reescribir un Mach-O firmado hace que macOS lo mate.
rm -f "$executable"
cp "$binary" "$executable"
cp "$tauri_dir/icons/icon.icns" "$contents/Resources/icon.icns"

# Parte del Info.plist del proyecto (texto del micrófono) y se completa.
plist="$contents/Info.plist"
cp "$tauri_dir/Info.plist" "$plist"
add() { plutil -replace "$1" "$2" "$3" "$plist"; }
add CFBundleIdentifier -string "$identifier"
add CFBundleName -string "$name"
add CFBundleDisplayName -string "$name"
add CFBundleExecutable -string whatsapp-app
add CFBundlePackageType -string APPL
add CFBundleIconFile -string icon.icns
add CFBundleShortVersionString -string "$version"
add CFBundleVersion -string "$version"
add LSMinimumSystemVersion -string "$minimum"
add NSHighResolutionCapable -bool YES
# El servidor de desarrollo de Astro es http://localhost.
add NSAppTransportSecurity -json '{"NSAllowsLocalNetworking":true}'

sign "$app"
# Registra el paquete para que los avisos tengan nombre e icono.
lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
if [ -x "$lsregister" ]; then "$lsregister" -f "$app" >/dev/null 2>&1 || true; fi

# exec conserva el PID, así `tauri dev` puede detener y relanzar la app.
exec "$executable" "$@"
