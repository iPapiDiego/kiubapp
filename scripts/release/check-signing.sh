#!/usr/bin/env bash
# Firma un archivo pequeño con los secretos de publicación y lo verifica con la
# clave pública de tauri.conf.json. No imprime la salida de las herramientas de
# firma, la clave ni la contraseña.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

fail() {
  echo "::error::$1" >&2
  exit 1
}

pubkey="$(jq -r '.plugins.updater.pubkey // ""' "$root/src-tauri/tauri.conf.json")"
[[ -n "$pubkey" ]] || fail 'Falta plugins.updater.pubkey en src-tauri/tauri.conf.json.'
[[ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]] || fail 'Falta el secreto TAURI_SIGNING_PRIVATE_KEY.'

echo 'prueba de firma' >"$work/prueba.txt"
(cd "$root" && bun run tauri signer sign "$work/prueba.txt" </dev/null >/dev/null 2>&1) ||
  fail 'No se pudo firmar: revisa TAURI_SIGNING_PRIVATE_KEY_PASSWORD (contraseña equivocada) y TAURI_SIGNING_PRIVATE_KEY.'

printf '%s' "$pubkey" | base64 --decode >"$work/clave.pub"
base64 --decode <"$work/prueba.txt.sig" >"$work/prueba.minisig"
minisign -V -q -m "$work/prueba.txt" -x "$work/prueba.minisig" -p "$work/clave.pub" >/dev/null 2>&1 ||
  fail 'La firma no corresponde a plugins.updater.pubkey: el secreto y la clave pública son de pares distintos.'

echo 'Firma correcta: los secretos corresponden a la clave pública del repositorio.'
