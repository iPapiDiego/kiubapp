#!/bin/bash
set -euo pipefail

if [ "$#" -lt 1 ]; then
  echo "macos-dev-run: falta la ruta del binario a ejecutar" >&2
  exit 1
fi

binary="$1"
identities="$(security find-identity -v -p codesigning 2>/dev/null || true)"

if [[ "$identities" == *"WhatsApp Dev"* ]]; then
  codesign --force --sign "WhatsApp Dev" --identifier com.whatsapp-app.desktop "$binary" >/dev/null
else
  echo "macos-dev-run: identidad 'WhatsApp Dev' no encontrada; se ejecuta sin firmar." >&2
fi

exec "$@"
