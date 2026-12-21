<div align="center">

# 💬 WhatsApp

**Cliente de escritorio ligero, rápido y seguro para WhatsApp Web en Linux y macOS.**

Construido con **Tauri v2**, **Rust**, **Astro**, **Tailwind CSS**, **TypeScript** y **Bun**.

![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-Backend-000000?style=flat-square&logo=rust&logoColor=white)
![Astro](https://img.shields.io/badge/Astro-Frontend-FF5D01?style=flat-square&logo=astro&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-UI-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Bun](https://img.shields.io/badge/Bun-Runtime_%26_Tests-FBF0DF?style=flat-square&logo=bun&logoColor=black)
![Platforms](https://img.shields.io/badge/OS-macOS_%7C_Linux-4A5568?style=flat-square)

</div>

---

> [!NOTE]
> El esqueleto base ya está configurado: **Bun**, **Astro + Tailwind CSS v4**, **Tauri v2** con permisos mínimos, estructura de carpetas, tests y documentación en [`docs/`](./docs). Las reglas de desarrollo, seguridad, caché y rendimiento están en [`CLAUDE.md`](./CLAUDE.md) y [`AGENTS.md`](./AGENTS.md).

## 🗺️ Estado del proyecto

- ✅ **Configuración base lista**: Bun + lockfile, Tailwind CSS v4, Tauri v2 (`src-tauri/`), capabilities mínimas, iconos macOS/Linux/Windows, tests base y documentación técnica.
- ✅ **Backend inicial**: instancia única, caché en memoria con TTL y límite, limpieza de caché en disco, validación de URLs oficiales de WhatsApp Web y comandos IPC tipados.
- ✅ **Vinculación Fase 1**: sidecar Go con whatsmeow + puente Rust y pantalla local para vincular por QR o número de teléfono; la webview remota de WhatsApp Web no se crea (se conserva para llamadas).
- ✅ **Fases 2–3 (chats y conversación)**: lista solo con chats reales (los contactos aparecen únicamente al buscar, marcados con `contact_only`; canales y difusiones sin mensajes guardados solo aparecen al buscar por nombre), sin abrir ni marcar chats como leídos hasta que el usuario los elige con clic o Enter; mensajes con texto, respuestas, reacciones, recibos, presencia y escritura; historial local de hasta 2000 mensajes por chat.
- ✅ **Fases 4–5 (multimedia y secciones)**: envío y descarga con protocolo de assets sobre `wa-media` (caché LRU de 500 MiB), galería, destacados, perfil, estados, comunidades, llamadas (se abren en WhatsApp oficial) e historial/revinculación; tema claro/oscuro/sistema y barra integrada en macOS.
- ✅ **Cristal de escritorio en macOS**: los cinco temas de escritorio permiten ajustar estilo de ventana, transparencia, transparencia extrema y material nativo desde Apariencia, guardados por tema con «Restablecer este tema»; Linux y navegador conservan un fondo sólido. La transmisión real del material queda pendiente de verificación visual; detalles en `docs/THEMES.md`.
- ✅ **Shell local y bloqueo**: navegación local entre secciones, bloqueo opcional por PIN fail-closed y reconexión con «Reconectando…».
- ✅ **Ciclo de vida y bandeja**: cerrar la ventana la oculta sin perder la sesión, bandeja con Mostrar/Recargar/Limpiar caché/Cerrar sesión/Salir, atajos Cmd/Ctrl+R/W/Q y reapertura desde el Dock en macOS.
- ✅ **Fase 6 (primer bloque)**: notificaciones nativas generadas en Rust (también con la ventana oculta o bloqueada; con bloqueo siempre genéricas), ajustes reales de notificaciones con preferencias privadas, agrupación por chat cada 3 s y resumen al conectar o reconectar, contador de no leídos del sidecar en Dock/lanzador/bandeja sin silenciados ni archivados, y pantalla de aviso con Reintentar si el llavero del sistema no está disponible (fail-closed, sin arrancar el sidecar).
- ✅ **Notas de voz**: captura nativa bajo demanda y envío Ogg/Opus PTT con pausa, cancelación y límite de 15 minutos; el compositor alterna micrófono y enviar, muestra una barra de grabación con onda, duración y controles (Esc cancela, Enter envía, Espacio pausa/reanuda), envía de forma optimista sin cancelar un envío ya iniciado al cambiar de chat, ocultar o bloquear, y explica los errores; fuera de Tauri simula niveles sin pedir micrófono.
- 🚧 **Próximos pasos**: cifrado local de las bases (resto de Fase 6), validación en Linux real y actualizador firmado.

## ✨ Objetivos y Características

- ⚡ **Alto rendimiento en Linux y macOS**: mínimo JavaScript en el cliente, comandos IPC asíncronos y optimizaciones específicas para **WebKitGTK** (Linux) y **WKWebView** (macOS).
- 🚀 **Caché inteligente y arranque rápido**: caché de recursos gestionada por la WebView, caché ligera en memoria en Rust (con límite y TTL) y precarga de configuración antes de mostrar la ventana.
- 🔒 **Privacidad y seguridad local**: bases locales `session.db` y `chats.db` en `app_data_dir()/wa` (directorio 0700, archivos 0600; sin cifrar todavía, pendiente de Fase 6), caché multimedia en `app_cache_dir/wa-media` y limpieza del almacén anterior al cerrar sesión, CSP estricta, capabilities mínimas en Tauri v2, navegación restringida a dominios oficiales y sin logs de datos sensibles.
- 🧱 **Instancia única y ciclo de vida nativo**: `tauri-plugin-single-instance`, bandeja del sistema con menú, ocultación de ventana al cerrar sin perder la sesión y salida real solo desde «Salir»/`Cmd/Ctrl+Q`.
- 🧹 **Control de datos**: la bandeja permite limpiar la caché (incluida `wa-media`) sin cerrar sesión o cerrar sesión tras confirmación nativa (logout del sidecar con plazo de 15 s y limpieza del almacén anterior). Linux está sin validar en un equipo real.
- 🧩 **Arquitectura modular**: separación estricta por capas y archivos mantenibles (objetivo 150–300 líneas, tope máximo 500 líneas).

## 🛠️ Stack Tecnológico

| Capa | Tecnología |
| :--- | :--- |
| **Desktop / Core** | [Tauri v2](https://v2.tauri.app/) + **Rust** |
| **Frontend** | [Astro](https://astro.build/) + [Tailwind CSS](https://tailwindcss.com/) + **TypeScript** |
| **Integración** | **WhatsApp Web** (gestionado desde Tauri v2; en Fase 1, sidecar Go con whatsmeow) |
| **Sidecar Fase 1** | **Go** (`sidecar/`, protocolo NDJSON v1 y SQLite privada) |
| **Runtime / Gestor / Tests** | [Bun](https://bun.sh/) (`bun test`) + `cargo test` |
| **Plataformas objetivo** | **macOS** (WKWebView) y **Linux** (WebKitGTK) |

## 📁 Arquitectura del Proyecto

```text
whatsapp-app/
├── CLAUDE.md                   # Reglas y arquitectura del proyecto
├── AGENTS.md                   # Espejo de CLAUDE.md
├── README.md                   # Este documento
├── astro.config.mjs
├── package.json
├── tsconfig.json
├── docs/                       # Documentación técnica
│   ├── ARCHITECTURE.md         # Capas, módulos, IPC y flujo de arranque
│   └── SECURITY_AND_CACHE.md   # Seguridad, privacidad y caché
├── public/                     # Assets estáticos (iconos, favicons)
├── src/                        # Frontend (Astro + Tailwind + TypeScript)
│   ├── assets/                 # Imágenes/SVG procesados por Astro
│   ├── components/
│   │   ├── ui/                 # Botones, modales, inputs reutilizables
│   │   └── whatsapp/           # Componentes del shell / WhatsApp Web
│   ├── layouts/                # Layouts base de Astro
│   ├── pages/                  # Rutas de Astro (index, settings, etc.)
│   ├── scripts/                # Lógica cliente TS ligera (eventos, shortcuts)
│   ├── lib/
│   │   ├── tauri/              # Wrappers tipados sobre `invoke` y `listen`
│   │   ├── platform.ts         # Detección y ajustes Linux / macOS
│   │   └── logger.ts           # Logging ligero sin datos sensibles
│   ├── styles/
│   │   ├── global.css          # Entrada de Tailwind, tokens y cristal
│   │   └── themes/             # Temas por archivo (light, dark, 5 de mockup, _template.css)
│   └── types/                  # Tipos TypeScript compartidos
├── tests/                      # Tests con `bun test`
│   ├── unit/
│   └── integration/
├── sidecar/                    # Sidecar Go (whatsmeow + protocolo NDJSON v1)
│   ├── main.go
│   └── internal/{protocol,waclient}/
└── src-tauri/                  # Backend Tauri v2 (Rust)
    ├── Cargo.toml
    ├── tauri.conf.json
    ├── capabilities/           # Permisos Tauri v2 (mínimo privilegio)
    ├── icons/                  # Iconos macOS (.icns), Windows (.ico) y PNG
    └── src/
        ├── main.rs             # Entrypoint binario
        ├── lib.rs              # Builder de Tauri, plugins, setup y handlers
        ├── commands/           # Comandos #[tauri::command] (app, whatsapp)
        ├── services/           # Ventana, bandeja, navegación, caché y estado
        ├── platform/           # Código específico por SO (Reopen en macOS, linux.rs)
        └── utils/              # Utilidades y errores tipados (error.rs)
```

## 📚 Documentación

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — capas, módulos Rust/frontend, contratos IPC, flujo de arranque y pruebas.
- [`docs/SECURITY_AND_CACHE.md`](./docs/SECURITY_AND_CACHE.md) — persistencia local, caché en memoria/disco, CSP, capabilities y navegación permitida.
- [`docs/THEMES.md`](./docs/THEMES.md) — contrato de tokens, esquema claro/oscuro y cómo añadir un tema paso a paso.
- [`CLAUDE.md`](./CLAUDE.md) y [`AGENTS.md`](./AGENTS.md) — reglas obligatorias de desarrollo, Git, UI (`ui-ux-pro-max`), modularidad y checklist de verificación.

## 🚀 Primeros Pasos

### Prerrequisitos

- [Bun](https://bun.sh/) (`>= 1.5`)
- [Rust & Cargo](https://www.rust-lang.org/) estables y CMake *(para `src-tauri/`)*; el lockfile actual incluye dependencias que requieren Rust 1.94. La CLI de Tauri v2 (`@tauri-apps/cli`) se instala con `bun install`
- Dependencias del sistema para **Tauri v2** según tu SO ([guía oficial](https://v2.tauri.app/start/prerequisites/)).
- Para captura de audio en Linux instala `libasound2-dev` y `pkg-config` al compilar; el paquete Debian requiere `libasound2` en ejecución y un dispositivo ALSA disponible (o la capa ALSA de PipeWire/PulseAudio). CMake compila libopus estáticamente; el sidecar Go sigue sin CGO.

### Instalación y desarrollo

```bash
# Instalar dependencias
bun install

# Levantar servidor de desarrollo de Astro
bun run dev

# Ejecutar la app de escritorio (Tauri v2 + frontend)
bun run tauri dev

# Compilar frontend para producción
bun run build
```

> Los scripts de Astro usan el runtime de Bun (`bunx --bun astro ...`), por lo que no dependen de la versión de Node del sistema.

### Firma local en macOS

En macOS, WKWebView guarda `com.apple.WebKit.WebCrypto.master+whatsapp-app` en el llavero atado a la firma del binario; si la firma cambia en cada compilación, el llavero vuelve a pedir permiso. Para evitarlo, `src-tauri/.cargo/config.toml` configura `scripts/macos-dev-run.sh` como runner de Cargo para `aarch64-apple-darwin` y `x86_64-apple-darwin` (la ruta es relativa a `src-tauri/`, el directorio de trabajo con el que Cargo ejecuta el runner). El script firma el binario con el certificado local **WhatsApp Dev** antes de ejecutarlo (`cargo run`, `cargo test`); si la identidad no existe, avisa por stderr y lo ejecuta sin firmar, por lo que en CI no falla. `bundle.macOS.signingIdentity` también usa `WhatsApp Dev`; el CI solo empaqueta en Linux, así que no se ve afectado.

Crear el certificado una sola vez:

1. Abre **Acceso a Llaveros** → **Asistente para certificados** → **Crear un certificado…**.
2. Nombre: `WhatsApp Dev`; Identidad: **Raíz autofirmada**; Tipo de certificado: **Firma de código**.
3. Si es necesario, abre el certificado en Acceso a Llaveros y en **Confianza** marca **Firma de código** como **Confiar siempre**.
4. Comprueba que aparece en `security find-identity -p codesigning` (sin `-v`: un certificado autofirmado recién creado puede no salir como identidad de confianza aunque `codesign` sí lo use).

## 🧪 Comandos Útiles

| Comando | Descripción |
| :--- | :--- |
| `bun install` | Instala las dependencias del proyecto |
| `bun run dev` | Inicia el servidor de desarrollo de Astro |
| `bun run build` | Compila el frontend a `./dist/` |
| `bun run preview` | Previsualiza el build de producción |
| `bun run tauri dev` | Ejecuta la app de escritorio en modo desarrollo |
| `bun run tauri build` | Compila la app de escritorio para distribución |
| `bun test` | Ejecuta los tests de TypeScript/frontend |
| `bunx tsc --noEmit` | Comprueba los tipos TypeScript |
| `bun run check` | Revisa componentes Svelte con `svelte-check` |
| `go test ./...` | Ejecuta los tests del sidecar Go *(en `sidecar/`)* |
| `scripts/build-sidecar.sh` | Genera `src-tauri/binaries/wa-sidecar-<triple>` |
| `cargo check` | Verifica compilación de Rust *(en `src-tauri/`)* |
| `cargo test` | Ejecuta los tests del backend Rust *(en `src-tauri/`)* |
| `cargo fmt --check` | Comprueba formato de Rust *(en `src-tauri/`)* |
| `cargo clippy -- -D warnings` | Lint estricto de Rust *(en `src-tauri/`)* |

## ⚙️ Integración Continua (CI)

El workflow [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) se ejecuta en `push` a `main`, en cada `pull_request` y de forma manual (`workflow_dispatch`); `concurrency` cancela las corridas anteriores del mismo ref. Usa versiones mayores fijas de las actions y no necesita secretos ni firma.

- **`checks`** (matriz `ubuntu-22.04` y `macos-latest`): en Ubuntu instala las dependencias de Tauri v2 (`libwebkit2gtk-4.1-dev` con `webkit2gtk-4.1 >= 2.38` por la feature `v2_38`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libxdo-dev`, `libssl-dev`, `libdbus-1-dev`, `patchelf`, `build-essential`, `curl`, `wget`, `file`, `pkg-config`) y Go (`sidecar/go.mod`); ejecuta `bun install --frozen-lockfile`, `bun run build`, `bun test`, `bunx tsc --noEmit`, `bun run check`, `go vet ./...` y `go test ./...` en `sidecar/`, `scripts/build-sidecar.sh` y, dentro de `src-tauri/`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` y `cargo test`.
- **`linux-bundle`** (Ubuntu 22.04, tras `checks`): genera el sidecar con `scripts/build-sidecar.sh`, compila los paquetes **sin firmar** `.deb` y `.AppImage` con `bun run tauri build --bundles deb,appimage` y los sube al artefacto **`linux-bundles`** (retención de 14 días).

**Descargar los paquetes de Linux**: en GitHub, abre **Actions** → selecciona la corrida → sección **Artifacts** → descarga **`linux-bundles`** (contiene `deb/*.deb` y `appimage/*.AppImage`). También puedes usar `gh run download -n linux-bundles`.

## 🔐 Seguridad y Privacidad

- Las bases locales `session.db` y `chats.db` viven en `app_data_dir()/wa` (sidecar; directorio `0700`, archivos `0600`) y todavía no están cifradas (pendiente de Fase 6); `wa-media` es caché en `app_cache_dir/wa-media` y al cerrar sesión se limpia el almacén de la WebView anterior.
- El protocolo de assets de Tauri solo expone `$APPCACHE/wa-media/**` y las rutas se validan antes de abrir o guardar archivos.
- El PIN se guarda como hash Argon2id en el **llavero del sistema** (macOS Keychain / Linux Secret Service vía `keyring`); nunca en texto plano. Si el llavero no está disponible al arrancar, la app abre en la pantalla de bloqueo con un aviso y «Reintentar» (fail-closed), sin arrancar el sidecar ni reintentar en bucle.
- Las **notificaciones nativas** se generan en Rust a partir de eventos en vivo del sidecar (no desde la UI), por lo que funcionan con la ventana oculta o bloqueada. Por defecto muestran «WhatsApp» / «Mensaje nuevo», sin nombre ni texto; el ajuste «Mostrar nombre y texto» (apagado de inicio) los incluye solo con la app desbloqueada. Nunca notifican mensajes propios, historial, chats silenciados/archivados, reacciones, ediciones, borrados, estados ni canales, ni el chat abierto con la ventana enfocada. Las preferencias se guardan en `app_data_dir()/notifications.json` (0600), se validan en IPC y la UI las recarga al desbloquear; el permiso del sistema se pide solo al activar las notificaciones.
- El contador de no leídos del Dock (macOS), del lanzador (Linux, si Tauri lo soporta) y de la bandeja sale del sidecar (consulta SQL `SUM`/`json_extract`, excluye silenciados y archivados y agrupa como máximo un recálculo cada 500 ms con uno final garantizado, fuera del manejador de eventos) y no se muestra contenido en logs.
- No se registran cookies, tokens, contenido de mensajes, números, QR, códigos ni rutas privadas en logs; el sidecar usa logger noop y Rust descarta su stderr.
- Mientras la app está bloqueada, los comandos `wa_*` y `whatsapp_navigate` se rechazan y los eventos `qr`/`pair-code` no se reenvían a la UI; el bloqueo es fail-closed (overlay visible hasta confirmar `lockStatus`).
- La navegación interna se restringe (cuando exista la vista remota) al host HTTPS exacto `web.whatsapp.com`; los enlaces externos se abren en el navegador del sistema y los popups no confiables se bloquean.
- CSP estricta y capability `shell` mínima en Tauri v2 (`src-tauri/capabilities/default.json`).

## ⚠️ Límites de whatsmeow

- Es una librería **no oficial**: puede dejar de funcionar con cambios de WhatsApp y su uso tiene riesgo para la cuenta.
- Las llamadas se abren en WhatsApp oficial tras confirmación, no dentro de la app.
- No se puede cambiar la foto de perfil (`profile_set_photo` devuelve `unsupported`) ni crear comunidades (solo se listan las existentes).
- `gallery_list` no devuelve enlaces de descarga; cada archivo se obtiene a partir de su mensaje.
- El historial puede llegar parcial o faltante (`wa_status.history`: `missing`, `partial` o `complete`); la app avisa y ofrece revincular.

Linux está sin validar en un equipo real.

## 📐 Convenciones

Las reglas completas de desarrollo, Git, modularidad, diseño UI (`ui-ux-pro-max`) y verificación están documentadas en [`CLAUDE.md`](./CLAUDE.md) y [`AGENTS.md`](./AGENTS.md).

---

<div align="center">
  <sub>Hecho con cuidado para macOS y Linux • Rendimiento y privacidad primero</sub>
</div>

El shell ocupa toda la ventana: la barra lateral cambia entre Chats, Llamadas, Estados, Comunidades, Galería, Destacados, Perfil y Ajustes (el botón de perfil muestra la foto de perfil propia y «YO» si no hay o falla, con el mismo avatar que la vista de Perfil) (Canales y Ajustes de WhatsApp siguen como «Próximamente»; Cmd/Ctrl+1–4 y Cmd/Ctrl+,). La pantalla de vinculación muestra QR con cuenta atrás (espera el siguiente evento y solo pide uno nuevo tras 30 s) o código por número de teléfono; con una sesión vinculada la interfaz y los datos locales aparecen de inmediato, si se pierde la conexión se conserva todo con un aviso «Conectando…» y `sidecar_unavailable` se reintenta solo con esperas cortas (100, 200, 400 ms…). El bloqueo por PIN es fail-closed: `LockScreen` arranca visible y cubre todo hasta que `lockStatus()` confirma que no hay bloqueo; si el llavero no está disponible muestra el aviso con «Reintentar» en lugar del teclado de PIN. Ajustes > Notificaciones tiene interruptores reales para mostrar notificaciones, mostrar nombre y texto y sonido, sin «Próximamente». En Ajustes > Apariencia, «Confirmaciones de lectura» es una preferencia local de visualización (activada por defecto): los ticks pendientes, enviados y entregados se ven en gris y solo el estado leído usa el color de acento; al desactivarla, lo leído se muestra en gris como entregado sin distinguirse. Es un ajuste solo visual, no cambia la privacidad real de la cuenta. En Chats, el menú «…» muestra iconos de 18 px para Canales, Comunidades y Archivados; el menú «+» del compositor incluye iconos de Foto, Vídeo, Documento y Audio; Destacados usa estrella rellena, tarjetas más compactas y metadatos del documento junto al nombre; Estados refuerza los segmentos de progreso y el anillo gris de vistos; y Galería muestra icono y etiqueta de tipo cuando una tarjeta no tiene miniatura.

En macOS el shell utiliza material nativo activo y un tinte propio en cada tema de escritorio; Cristal puro y macOS emplean `popover` por defecto. El estilo de ventana, la transparencia, la transparencia extrema y el material se ajustan en Apariencia y se recuerdan por tema; el material cambia sin retirar la vista nativa y Linux conserva superficies sólidas.

### Sidecar de vinculación

El sidecar Go (`sidecar/`, whatsmeow + SQLite privada en `app_data_dir()/wa`) requiere la versión de Go de `sidecar/go.mod`. Ejecuta `scripts/build-sidecar.sh` antes de iniciar o empaquetar para generar el binario del triple Rust anfitrión; sin él la vinculación queda indisponible y la UI ofrece Reintentar. Los eventos `message_upsert` en vivo marcan `live`, `muted`, `archived`, `chat_name`, `chat_kind` y `preview` para que Rust decida las notificaciones sin depender de la UI; el evento `unread` transporta solo el total de chats no silenciados ni archivados (agrupado en el sidecar cada 500 ms como máximo, con recálculo final y limpieza de temporizador/goroutine al cerrar o cerrar sesión); `emitMessage` no consulta el chat para mensajes de historial. `pair_qr` es idempotente mientras hay un QR activo y whatsmeow rota los códigos por la misma conexión; `logout` tiene un plazo remoto de 15 s, borra el dispositivo local con plazo de 5 s (`local_delete_failed` si falla) y, tras un cierre correcto, Rust limpia el almacén de la WebView anterior. Los eventos `qr` y `pair-code` no se reenvían con la app bloqueada; el protocolo y la seguridad están en `docs/ARCHITECTURE.md` y `docs/SECURITY_AND_CACHE.md`. Comprobaciones independientes: `go vet ./...` y `go test -race ./...` en `sidecar/`.

En macOS, el control de transparencia de los temas de escritorio ajusta tanto los velos de la interfaz como la intensidad del efecto nativo de la ventana.
