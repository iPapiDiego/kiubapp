#!/usr/bin/env bash
# Falla si package.json, Cargo.toml, tauri.conf.json y la etiqueta (opcional) no coinciden.
# Uso: scripts/check-version.sh [vX.Y.Z]
set -euo pipefail

root="${WA_ROOT:-$(cd "$(dirname "$0")/.." && pwd)}"
json_version() { sed -n 's/^ *"version": *"\([^"]*\)".*/\1/p' "$1" | head -n 1; }

pkg="$(json_version "$root/package.json")"
tauri="$(json_version "$root/src-tauri/tauri.conf.json")"
cargo="$(awk '/^\[/{in_pkg=($0=="[package]")} in_pkg && /^version *=/{gsub(/[" ]/,""); sub(/^version=/,""); print; exit}' "$root/src-tauri/Cargo.toml")"

echo "package.json=$pkg Cargo.toml=$cargo tauri.conf.json=$tauri${1:+ etiqueta=$1}"
if [[ -z "$tauri" || "$pkg" != "$tauri" || "$cargo" != "$tauri" ]]; then
  echo 'Error: las versiones no coinciden.' >&2
  exit 1
fi
if [[ -n "${1:-}" && "$1" != "v$tauri" ]]; then
  echo "Error: la etiqueta debe ser v$tauri." >&2
  exit 1
fi
