#!/usr/bin/env bash
# Genera el .dmg para Apple Silicon y lo comprueba. No abre ni instala la app.
# Variables opcionales: WA_SIDECAR_DIR (dónde dejar el sidecar), CMAKE (ruta a cmake).
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
identity_name='WhatsApp Dev'
sidecar_dir="${WA_SIDECAR_DIR:-$root/src-tauri/binaries}"
work="$(mktemp -d)"
mount="$work/volumen"
tmp_sidecar=''

cleanup() {
  if [[ -d "$mount/KiubApp.app" ]]; then
    hdiutil detach "$mount" -quiet || echo "Aviso: no se pudo desmontar $mount" >&2
  fi
  if [[ -n "$tmp_sidecar" ]]; then rm -f "$tmp_sidecar"; fi
  rmdir "$mount" "$work" 2>/dev/null || true
}
trap cleanup EXIT

die() { echo "Error: $*" >&2; exit 1; }

[[ "$(uname -s)" == Darwin && "$(uname -m)" == arm64 ]] || die 'solo se compila en un Mac con Apple Silicon.'
# CMake primero: sin él la compilación fallaría a mitad, al construir libopus.
if ! command -v "${CMAKE:-cmake}" >/dev/null; then
  die 'falta CMake. Instálalo con: brew install cmake   (o indica su ruta en la variable CMAKE).'
fi
for tool in go bun cargo codesign hdiutil; do
  command -v "$tool" >/dev/null || die "falta «${tool}»."
done

# Sidecar: se compila a un temporal y se mueve, porque la app abierta puede estar usándolo.
mkdir -p "$sidecar_dir"
sidecar_dir="$(cd "$sidecar_dir" && pwd)"
tmp_sidecar="$(mktemp "$sidecar_dir/.wa-sidecar.XXXXXX")"
(cd "$root/sidecar" && CGO_ENABLED=0 GOOS=darwin GOARCH=arm64 \
  go build -trimpath -ldflags '-s -w' -o "$tmp_sidecar" .)
chmod 755 "$tmp_sidecar"
mv -f "$tmp_sidecar" "$sidecar_dir/wa-sidecar-aarch64-apple-darwin"
tmp_sidecar=''

identities="$(security find-identity -p codesigning 2>/dev/null || true)"
if grep -Fq "\"$identity_name\"" <<<"$identities"; then
  identity="$identity_name"
  echo "Se firma con el certificado «${identity_name}»."
else
  identity='-'
  cat >&2 <<AVISO
AVISO: no está el certificado «${identity_name}»; se firma ad hoc.
  - macOS puede volver a pedir permiso de llavero y de micrófono en cada versión.
  - En otro Mac habrá que autorizar la app en Ajustes del Sistema > Privacidad y seguridad.
AVISO
fi

updater_artifacts=true
pubkey="$(sed -n 's/.*"pubkey": *"\([^"]*\)".*/\1/p' "$root/src-tauri/tauri.conf.json" | head -n 1)"
if [[ -z "${TAURI_SIGNING_PRIVATE_KEY:-}" || -z "$pubkey" ]]; then
  updater_artifacts=false
  echo 'AVISO: faltan TAURI_SIGNING_PRIVATE_KEY o plugins.updater.pubkey; se genera el .dmg sin actualizador.' >&2
fi

overrides="{\"bundle\":{\"externalBin\":[\"$sidecar_dir/wa-sidecar\"],\"macOS\":{\"signingIdentity\":\"$identity\"},\"createUpdaterArtifacts\":$updater_artifacts}}"
(cd "$root" && bun run tauri build --bundles app,dmg --config "$overrides")

version="$(sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$root/src-tauri/tauri.conf.json" | head -n 1)"
dmg="$root/src-tauri/target/release/bundle/dmg/KiubApp_${version}_aarch64.dmg"
[[ -f "$dmg" ]] || die 'no se generó el .dmg esperado.'

echo '== Comprobaciones =='
hdiutil verify "$dmg"
mkdir -p "$mount"
hdiutil attach "$dmg" -nobrowse -readonly -mountpoint "$mount" -quiet
app="$mount/KiubApp.app"
[[ -L "$mount/Applications" ]] || die 'el .dmg no trae el acceso a Aplicaciones.'
codesign --verify --deep --strict --verbose=2 "$app"
[[ -x "$app/Contents/MacOS/wa-sidecar" ]] || die 'falta el sidecar dentro de la app.'
codesign --verify --strict --verbose=2 "$app/Contents/MacOS/wa-sidecar"
entitlements="$(codesign -d --entitlements - --xml "$app" 2>/dev/null)"
audio="$(plutil -extract 'com\.apple\.security\.device\.audio-input' raw -o - - <<<"$entitlements" || true)"
[[ "$audio" == true ]] || die 'la firma no incluye el permiso de micrófono de Entitlements.plist.'
text="$(plutil -extract NSMicrophoneUsageDescription raw -o - "$app/Contents/Info.plist" || true)"
[[ -n "$text" ]] || die 'falta el texto de micrófono en Info.plist.'
[[ -f "$app/Contents/Resources/LICENSE" ]] || die 'falta la licencia dentro de la app.'
[[ -s "$app/Contents/Resources/THIRD_PARTY_LICENSES.txt" ]] || die 'faltan las licencias de terceros dentro de la app.'
echo 'Sidecar firmado, permiso, texto de micrófono y licencia: correctos.'
echo "Listo: ${dmg#"$root/"} ($(du -h "$dmg" | cut -f1 | tr -d ' '))"
