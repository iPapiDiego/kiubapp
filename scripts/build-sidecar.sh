#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
triple="$(rustc -vV | sed -n 's/^host: //p')"
if [[ -z "$triple" ]]; then
  echo 'Could not determine Rust host target' >&2
  exit 1
fi
mkdir -p "$root/src-tauri/binaries"
cd "$root/sidecar"
CGO_ENABLED=0 go build -trimpath -ldflags '-s -w' -o "$root/src-tauri/binaries/wa-sidecar-$triple" .
