# Medición de velocidad (C9)

Comando único, sin dependencias nuevas:

```sh
bun scripts/perf/run.ts --folder <carpeta-del-código> --label "<etiqueta>" --out <salida.json>
```

- Acepta cualquier carpeta con el código fuente (`package.json`, `src/`, `sidecar/`); por ejemplo una copia de
  `git archive 47fd619` en `$TMPDIR`. No usa `git` ni modifica la carpeta medida.
- Compila en un árbol temporal y reutiliza `node_modules` (de la carpeta medida o del repositorio actual) y las
  cachés de Bun/Go/Astro. No descarga dependencias. Al terminar borra solo su carpeta temporal.
- Opciones: `--runs 10` (por defecto), `--warmups 1`, `--only all|ui|sidecar`, `--node-modules <ruta>`,
  `--out <json>`. El JSON sale por stdout y, si se indica, también a `--out`.
- **Interfaz (sin ventana)**: compila el frontend y lo abre en Chrome/Chromium headless (`CHROME_PATH` si hace
  falta) en el modo demo de la app, con datos inventados. Mide:
  - `ui.startup_ms`: navegación hasta lista visible con filas pintadas.
  - `ui.chat_switch_ms`: mediana de 12 cambios entre chats activos por repetición.
  - `ui.memory_after_20_chats_mb`: `usedJSHeapSize` del renderer tras abrir 20 chats distintos (activos, canales,
    comunidades y archivados) y forzar GC.
  - No mide la app nativa Tauri/WKWebView ni la memoria del proceso nativo: eso exigiría abrir la app nativa.
- **Sidecar**: copia `sidecar/` al árbol temporal, añade `seed/main.go` (sin tocar el original) y compila el
  binario y el generador con `GOPROXY=off`. Genera una `chats.db` cifrada sintética de 500 MiB (125 filas de 4 MiB,
  como `sidecar/internal/securedb/startup_benchmark_test.go`), arranca el sidecar real con la clave por tubería
  (`--key-fd 3`) y mide hasta `storage_state` con `phase: ready`. La base y la caché se reutilizan tras el
  calentamiento; el calentamiento incluye la preparación inicial (p. ej. la copia de seguridad de 2.0.0).
- Cada métrica guarda las 10 muestras, mediana, p95 (rango más cercano), mínimo y máximo en JSON.

La comparación buena se hace al cerrar, con las dos versiones seguidas y la máquina libre; la medida de la 1.8.0
hecha mientras otros agentes compilaban es provisional.
