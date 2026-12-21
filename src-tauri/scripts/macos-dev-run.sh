#!/bin/bash
set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "macos-dev-run: falta la ruta del binario a ejecutar" >&2
  exit 1
fi

binary="$1"
identities="$(security find-identity -p codesigning 2>/dev/null || true)"

if grep -Fq '"WhatsApp Dev"' <<< "$identities"; then
  if ! codesign --force --sign "WhatsApp Dev" --identifier com.whatsapp-app.desktop "$binary" >/dev/null; then
    echo "macos-dev-run: fallo al firmar con 'WhatsApp Dev'; se ejecuta sin firmar." >&2
  fi
else
  echo "macos-dev-run: identidad 'WhatsApp Dev' no encontrada; se ejecuta sin firmar." >&2
fi

exec "$@"
